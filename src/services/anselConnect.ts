import type { AnselIdentity, ApiConfig, ProviderEndpointConfig } from '@/types/gallery'
import { DEFAULT_API_CONFIG } from '@/store/studioConfig'
import { smartFetch } from './aiGenerator'

const SESSION_KEY = 'pose_atlas_ansel_pkce'
interface Browser {
  location: Pick<Location, 'href' | 'origin' | 'assign'>
  history: Pick<History, 'state' | 'replaceState'>
  sessionStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  crypto: Crypto
}

interface AnselSettings {
  clientId: string
  loginUrl: string
  baseUrl: string
  name: string
}

function httpsBase(value?: string) {
  if (!value?.trim()) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
    return url.origin + url.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

// 配置不全时不渲染入口，也不向无效地址发送授权码。
export function anselSettings(env: Record<string, string | undefined>): AnselSettings | null {
  const loginUrl = httpsBase(env.VITE_ANSEL_LOGIN_URL)
  const api = httpsBase(env.VITE_ANSEL_API_URL)
  const clientId = env.VITE_ANSEL_CLIENT_ID?.trim()
  if (!loginUrl || !api || !clientId) return null
  return {
    clientId,
    loginUrl,
    baseUrl: api.endsWith('/v1') ? api : api + '/v1',
    name: env.VITE_ANSEL_NAME?.trim() || 'Ansel',
  }
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function authorizationUrl(settings: AnselSettings, origin: string, challenge: string, state: string) {
  const url = new URL(settings.loginUrl + '/oauth/authorize')
  url.searchParams.set('client_id', settings.clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', origin + '/settings')
  url.searchParams.set('scope', 'openid profile email gateway.key')
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  return url.href
}

export async function beginAnselConnect(settings: AnselSettings, browser: Browser) {
  const { crypto, location, sessionStorage } = browser
  sessionStorage.removeItem(SESSION_KEY)
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const href = authorizationUrl(settings, location.origin, base64url(new Uint8Array(digest)), state)
  const { loginUrl, baseUrl, clientId } = settings
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ verifier, state, loginUrl, baseUrl, clientId }))
  try {
    location.assign(href)
  } catch (error) {
    sessionStorage.removeItem(SESSION_KEY)
    throw error
  }
}

export function connectedConfig(prev: ApiConfig, baseUrl: string, apiKey: string, identity: AnselIdentity): ApiConfig {
  return {
    ...prev,
    activeProvider: 'gpt',
    useProxy: true,
    providers: {
      ...prev.providers,
      gpt: { ...prev.providers.gpt, baseUrl, apiKey, model: 'gpt-image-2.5', anselConnected: true, anselIdentity: identity },
    },
    gptParams: { ...prev.gptParams, endpointMode: 'images_edits' },
  }
}

// 改地址或重置时不把已签发的密钥带到其他服务；手动填入的新密钥不归 Ansel 管理。
export function gptEndpointPatch(current: ProviderEndpointConfig, patch: Partial<ProviderEndpointConfig>) {
  if (!current.anselConnected || (patch.baseUrl === undefined && patch.apiKey === undefined)) return patch
  return { apiKey: '', ...patch, anselConnected: false, anselIdentity: undefined }
}

// 旧版只有密钥标记，不能据此显示为已登录。
export function anselIdentity(gpt: ProviderEndpointConfig) {
  const identity = gpt.anselIdentity
  if (!gpt.anselConnected || !nonEmpty(gpt.apiKey) || !nonEmpty(identity?.name) ||
      typeof identity.email !== 'string') return null
  return identity
}

// Passport 撤销令牌会连带吊销整条授权和生图密钥，不能在换钥成功时提前撤销。
// 退出时已没有保留的令牌，只清除本地账号和受管配置。
export function disconnectAnsel(prev: ApiConfig): ApiConfig {
  const gpt = prev.providers.gpt
  if (!gpt.anselConnected) return prev
  const defaults = DEFAULT_API_CONFIG
  return {
    ...prev,
    ...(prev.activeProvider === 'gpt' && { activeProvider: defaults.activeProvider, useProxy: defaults.useProxy }),
    providers: {
      ...prev.providers,
      gpt: { ...defaults.providers.gpt, customModel: gpt.customModel },
    },
    gptParams: { ...prev.gptParams, endpointMode: defaults.gptParams.endpointMode },
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

type CallbackResult = 'connected' | 'denied' | 'invalid_state' | 'failed' | 'idle'

export async function finishAnselConnect(
  settings: AnselSettings | null,
  browser: Browser,
  update: (change: (prev: ApiConfig) => ApiConfig) => void,
  request = smartFetch
): Promise<CallbackResult> {
  const url = new URL(browser.location.href)
  const params = url.searchParams
  if (url.pathname !== '/settings' || !['code', 'state', 'error'].some((key) => params.has(key))) return 'idle'

  const states = params.getAll('state')
  const codes = params.getAll('code')
  const error = params.get('error')
  for (const key of ['code', 'state', 'error', 'error_description', 'error_uri']) params.delete(key)

  try {
    // 在首次 await 前清理地址并消费会话，刷新或 StrictMode 重挂载都不会重复换码。
    let raw: string | null
    try {
      raw = browser.sessionStorage.getItem(SESSION_KEY)
      browser.sessionStorage.removeItem(SESSION_KEY)
    } finally {
      browser.history.replaceState(browser.history.state, '', url.href)
    }
    if (!settings) return 'idle'
    if (!raw || states.length !== 1 || !states[0]) return 'invalid_state'
    const pending = JSON.parse(raw)
    if (pending?.state !== states[0] || pending.loginUrl !== settings.loginUrl ||
        pending.baseUrl !== settings.baseUrl || pending.clientId !== settings.clientId ||
        typeof pending.verifier !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(pending.verifier)) return 'invalid_state'
    if (error !== null) return error === 'access_denied' ? 'denied' : 'failed'
    if (codes.length !== 1 || !codes[0].trim()) return 'failed'

    const tokenResponse = await request(settings.loginUrl + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: codes[0],
        redirect_uri: browser.location.origin + '/settings',
        client_id: settings.clientId,
        code_verifier: pending.verifier,
      }).toString(),
    }, true)
    if (!tokenResponse.ok) return 'failed'
    const token = await tokenResponse.json()
    if (token?.error || !nonEmpty(token?.access_token)) return 'failed'
    const headers = { Authorization: 'Bearer ' + token.access_token }

    const userResponse = await request(settings.loginUrl + '/userinfo', { method: 'GET', headers }, true)
    if (!userResponse.ok) return 'failed'
    const user = await userResponse.json()
    // 授权页允许单独取消邮箱权限。
    if (user?.error || !nonEmpty(user?.name) || (user.email !== undefined && !nonEmpty(user.email))) return 'failed'
    const identity = { name: user.name.trim(), email: user.email?.trim() ?? '' }

    const keyResponse = await request(settings.baseUrl + '/key/exchange', { method: 'POST', headers }, true)
    if (!keyResponse.ok) return 'failed'
    const result = await keyResponse.json()
    const data = result?.data
    if (result?.error || !nonEmpty(data?.key) || !nonEmpty(data.key_id) || !nonEmpty(data.issuance_id)) return 'failed'
    const key = data.key.trim()
    update((prev) => connectedConfig(prev, settings.baseUrl, key, identity))
    return 'connected'
  } catch {
    return 'failed'
  }
}
