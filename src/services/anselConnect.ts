import { createAnselConnect, type AnselCallbackResult } from '@ansel/connect'
import type { AnselIdentity, ApiConfig, ProviderEndpointConfig } from '@/types/gallery'
import { DEFAULT_API_CONFIG } from '@/store/studioConfig'
import { smartFetch } from './aiGenerator'

interface AnselSettings {
  clientId: string
  loginUrl: string
  baseUrl: string
  name: string
}

export function httpsBase(value?: string) {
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

function createStudioConnect(settings: AnselSettings) {
  return createAnselConnect({
    clientId: settings.clientId,
    loginUrl: settings.loginUrl,
    apiUrl: settings.baseUrl,
    redirectUri: location.origin + '/settings',
    fetch(input, init = {}) {
      const url = input instanceof Request ? input.url : String(input)
      return smartFetch(url, init, true)
    },
  })
}

export function signInWithAnsel(settings: AnselSettings) {
  return createStudioConnect(settings).signIn()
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

export type AnselEndpoint = Pick<ProviderEndpointConfig, 'baseUrl' | 'apiKey' | 'anselConnected' | 'anselIdentity'>

// 旧版只有密钥标记，不能据此显示为已登录。
export function anselIdentity(gpt: AnselEndpoint) {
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

type UpdateConfig = (change: (prev: ApiConfig) => ApiConfig) => void

export function applyAnselCallback(result: AnselCallbackResult, update: UpdateConfig): CallbackResult {
  if (result.status !== 'connected') return result.status
  const { baseUrl, key, user } = result
  // 工作台需要模型密钥才能连接，只保存密钥和展示身份。
  if (!key) return 'failed'
  update((prev) => connectedConfig(prev, baseUrl, key.value, { name: user.name, email: user.email ?? '' }))
  return 'connected'
}

export async function finishAnselConnect(settings: AnselSettings | null, update: UpdateConfig): Promise<CallbackResult> {
  if (!settings) return 'idle'
  try {
    const result = await createStudioConnect(settings).handleCallback()
    return applyAnselCallback(result, update)
  } catch {
    return 'failed'
  }
}
