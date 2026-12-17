import type { ApiConfig, ProviderEndpointConfig } from '@/types/gallery'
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
  if (!loginUrl || !api) return null
  return {
    loginUrl,
    baseUrl: api.endsWith('/v1') ? api : api + '/v1',
    name: env.VITE_ANSEL_NAME?.trim() || 'Ansel',
  }
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function authorizationUrl(loginUrl: string, origin: string, challenge: string, state: string) {
  const url = new URL(loginUrl + '/auth')
  url.searchParams.set('callback_url', origin + '/settings')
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
  const href = authorizationUrl(settings.loginUrl, location.origin, base64url(new Uint8Array(digest)), state)
  const { loginUrl, baseUrl } = settings
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ verifier, state, loginUrl, baseUrl }))
  try {
    location.assign(href)
  } catch (error) {
    sessionStorage.removeItem(SESSION_KEY)
    throw error
  }
}

export function connectedConfig(prev: ApiConfig, baseUrl: string, apiKey: string): ApiConfig {
  return {
    ...prev,
    activeProvider: 'gpt',
    useProxy: true,
    providers: {
      ...prev.providers,
      gpt: { ...prev.providers.gpt, baseUrl, apiKey, model: 'gpt-image-2.5', anselConnected: true },
    },
    gptParams: { ...prev.gptParams, endpointMode: 'images_edits' },
  }
}

// 改地址或重置时不把已签发的密钥带到其他服务；手动填入的新密钥不归 Ansel 管理。
export function gptEndpointPatch(current: ProviderEndpointConfig, patch: Partial<ProviderEndpointConfig>) {
  if (!current.anselConnected || (patch.baseUrl === undefined && patch.apiKey === undefined)) return patch
  return { apiKey: '', ...patch, anselConnected: false }
}

export function disconnectAnsel(prev: ApiConfig): ApiConfig {
  const gpt = prev.providers.gpt
  if (!gpt.anselConnected) return prev
  const defaults = DEFAULT_API_CONFIG
  return {
    ...prev,
    providers: {
      ...prev.providers,
      gpt: { ...defaults.providers.gpt, customModel: gpt.customModel },
    },
    gptParams: { ...prev.gptParams, endpointMode: defaults.gptParams.endpointMode },
  }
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
        pending.baseUrl !== settings.baseUrl || typeof pending.verifier !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(pending.verifier)) return 'invalid_state'
    if (error !== null) return error === 'access_denied' ? 'denied' : 'failed'
    if (codes.length !== 1 || !codes[0].trim()) return 'failed'

    const response = await request(settings.loginUrl + '/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codes[0], code_verifier: pending.verifier, code_challenge_method: 'S256' }),
    }, true)
    if (!response.ok) return 'failed'
    const result = await response.json()
    if (result?.error || typeof result?.key !== 'string' || !result.key.trim() ||
        typeof result.user_id !== 'string' || !result.user_id.trim()) return 'failed'
    const key = result.key.trim()
    update((prev) => connectedConfig(prev, settings.baseUrl, key))
    return 'connected'
  } catch {
    return 'failed'
  }
}
