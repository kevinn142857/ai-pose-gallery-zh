import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AnselCallbackResult } from '@ansel/connect'
import {
  anselIdentity, anselSettings, applyAnselCallback, connectedConfig,
  disconnectAnsel, finishAnselConnect, gptEndpointPatch, signInWithAnsel,
} from '../src/services/anselConnect'
import { handleProxy } from '../functions/api/proxy'
import { generateCharacterImage } from '../src/services/aiGenerator'
import { DEFAULT_API_CONFIG, mergeStoredConfig } from '../src/store/studioConfig'
import type { ApiConfig } from '../src/types/gallery'

const env = { VITE_ANSEL_CLIENT_ID: 'gallery', VITE_ANSEL_LOGIN_URL: 'https://login.example/', VITE_ANSEL_API_URL: 'https://api.example/' }
const settings = anselSettings(env)!
const origin = 'http://127.0.0.1:5174'
const callback = origin + '/settings'

const identity = { name: '小林', email: 'test@example.com' }
const connected = {
  status: 'connected',
  baseUrl: 'https://api.example/team/v1',
  user: { id: 'user-id', ...identity },
  key: { value: 'example-key', keyId: 'key-id', issuanceId: 'issuance-id' },
  tokens: { accessToken: 'test-access', idToken: 'test-id', refreshToken: 'test-refresh' },
} satisfies AnselCallbackResult

function recordUpdates() {
  const writes: ApiConfig[] = []
  const update = (change: (prev: ApiConfig) => ApiConfig) => { writes.push(change(DEFAULT_API_CONFIG)) }
  return { writes, update }
}

test('hide login without both HTTPS endpoints and a client ID, normalize gateway and display name', () => {
  assert.equal(anselSettings({}), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_CLIENT_ID: undefined }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_CLIENT_ID: '  ' }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_LOGIN_URL: ' ' }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_LOGIN_URL: 'http://localhost' }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_API_URL: undefined }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_API_URL: 'http://api.example' }), null)
  assert.equal(settings.name, 'Ansel')
  assert.equal(settings.baseUrl, 'https://api.example/v1')
  const custom = anselSettings({ ...env, VITE_ANSEL_API_URL: 'https://api.example/v1/', VITE_ANSEL_NAME: ' Demo ' })
  assert.deepEqual(custom, { ...settings, name: 'Demo' })
})

test('成功连接只写一次密钥和展示身份，未授权邮箱时保存空字符串', () => {
  for (const user of [connected.user, { id: 'user-id', name: identity.name }]) {
    const { writes, update } = recordUpdates()
    assert.equal(applyAnselCallback({ ...connected, user }, update), 'connected')
    const expected = { name: identity.name, email: 'email' in user ? identity.email : '' }
    assert.deepEqual(writes, [connectedConfig(DEFAULT_API_CONFIG, connected.baseUrl, 'example-key', expected)])
  }
})

test('未配置登录时直接返回 idle，不写配置', async () => {
  const { writes, update } = recordUpdates()
  assert.equal(await finishAnselConnect(null, update), 'idle')
  assert.deepEqual(writes, [])
})

const cases: [AnselCallbackResult, string][] = [
  [{ ...connected, key: null }, 'failed'],
  [{ status: 'idle' }, 'idle'],
  [{ status: 'denied' }, 'denied'],
  [{ status: 'invalid_state' }, 'invalid_state'],
  [{ status: 'failed', step: 'authorize', reason: 'rejected', error: 'server_error' }, 'failed'],
  [{ status: 'failed', step: 'key', reason: 'already_issued' }, 'failed'],
  [{ status: 'failed', step: 'token', reason: 'network' }, 'failed'],
  [{ status: 'failed', step: 'userinfo', reason: 'http' }, 'failed'],
  [{ status: 'failed', step: 'key', reason: 'malformed' }, 'failed'],
]
for (const [result, expected] of cases) {
  const label = result.status === 'failed' ? result.reason : result.status === 'connected' ? '无密钥' : result.status
  test(`SDK 返回 ${label} 时工作台返回 ${expected}，不写配置`, () => {
    const { writes, update } = recordUpdates()
    assert.equal(applyAnselCallback(result, update), expected)
    assert.deepEqual(writes, [])
  })
}

test('SDK 三类请求均经 /api/proxy 转发，仅向白名单内的目标发送所需凭据', async (t) => {
  const storage = new Map<string, string>()
  const location = { origin, href: callback, assign(url: string | URL) { this.href = String(url) } }
  const browser = {
    location,
    history: { replaceState(_state: unknown, _unused: string, url: string) { location.href = url } },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    },
  }
  for (const [name, value] of Object.entries(browser)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }

  const responses = [
    { access_token: 'test-access', id_token: 'test-id', refresh_token: 'test-refresh' },
    { ...identity, sub: 'user-id', email_verified: true },
    { data: { key: 'example-key', key_id: 'key-id', issuance_id: 'issuance-id' } },
  ]
  const proxyTargets: (string | null)[] = []
  const upstream: Request[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    // 浏览器请求交给实际代理处理，只模拟代理收到的上游响应。
    if (path === '/api/proxy') {
      const request = new Request(origin + path, init)
      proxyTargets.push(request.headers.get('x-target-url'))
      request.headers.set('cookie', 'local-only=true')
      assert.equal((await handleProxy({ request: request.clone() })).status, 403)
      const response = await handleProxy({ request, env: { PROXY_ALLOWED_ORIGINS: 'https://login.example,https://api.example' } })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      return response
    }
    upstream.push(new Request(path, init))
    return Response.json(responses[upstream.length - 1])
  })

  await signInWithAnsel(settings)
  const params = new URL(location.href).searchParams
  assert.equal(params.get('redirect_uri'), callback)
  location.href = callback + '?code=one-use&state=' + params.get('state')
  const { writes, update } = recordUpdates()
  assert.equal(await finishAnselConnect(settings, update), 'connected')
  assert.deepEqual(proxyTargets, ['https://login.example/oauth/token', 'https://login.example/userinfo', 'https://api.example/v1/key/exchange'])
  assert.deepEqual(upstream.map((request) => request.url), proxyTargets)
  for (const request of upstream) {
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.has('cookie'), false)
    assert.equal(request.headers.has('x-target-url'), false)
  }
  const [token, userinfo, exchange] = upstream
  for (const request of [token, userinfo]) {
    assert.equal(request.headers.get('content-type'), 'application/x-www-form-urlencoded')
    assert.equal(request.headers.has('authorization'), false)
  }
  assert.equal(new URLSearchParams(await token.text()).get('client_id'), settings.clientId)
  assert.equal(await userinfo.text(), 'access_token=test-access')
  assert.equal(exchange.headers.get('authorization'), 'Bearer test-access')
  assert.equal(writes.length, 1)
  const saved = JSON.stringify(writes[0])
  assert.doesNotMatch(saved, /test-access|test-id|test-refresh|user-id|key-id|issuance-id|email_verified/)
  const config = mergeStoredConfig(JSON.parse(saved))
  assert.equal(config.activeProvider, 'gpt')
  assert.equal(config.useProxy, true)
  assert.equal(config.gptParams.endpointMode, 'images_edits')
  assert.deepEqual(config.providers, {
    ...DEFAULT_API_CONFIG.providers,
    gpt: {
      baseUrl: 'https://api.example/v1', model: 'gpt-image-2.5', apiKey: 'example-key', customModel: '',
      anselConnected: true, anselIdentity: identity,
    },
  })
  assert.deepEqual(anselIdentity(config.providers.gpt), identity)
  assert.equal(anselIdentity({ ...config.providers.gpt, anselIdentity: undefined }), null)
  assert.equal(anselIdentity({ ...config.providers.gpt, apiKey: '' }), null)
})

test('资料接口的错误状态、内容类型和响应体经代理原样返回', async (t) => {
  const body = '{ "error": "invalid_token" }'
  const contentType = 'application/json; charset=utf-8'
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 401, headers: { 'Content-Type': contentType } }))
  const request = new Request(origin + '/api/proxy', {
    method: 'POST',
    headers: { 'x-target-url': settings.loginUrl + '/userinfo', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'access_token=expired',
  })
  const response = await handleProxy({ request, env: { PROXY_ALLOWED_ORIGINS: settings.loginUrl } })
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('content-type'), contentType)
  assert.equal(await response.text(), body)
})

test('generation sends three files to the gateway through the existing proxy', async (t) => {
  const config = connectedConfig(DEFAULT_API_CONFIG, settings.baseUrl, 'example-key', identity)
  const calls: { path: string, init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    return Response.json({ data: [{ b64_json: 'AA==' }] })
  })
  const result = await generateCharacterImage({
    config,
    prompt: 'test',
    recipe: {
      portrait: null, costume: null, pose: null,
      extraImages: ['AA==', 'AQ==', 'Ag=='].map((data, i) => ({
        id: String(i), name: 'ref_' + i, url: 'data:image/png;base64,' + data,
      })),
    },
  })
  assert.equal(result.providerUsed, 'gpt')
  assert.equal(calls.length, 1)
  const [{ path, init }] = calls
  assert.equal(path, '/api/proxy')
  const headers = new Headers(init.headers)
  assert.equal(headers.get('x-target-url'), 'https://api.example/v1/images/edits')
  assert.equal(headers.get('authorization'), 'Bearer example-key')
  assert.ok(init.body instanceof FormData)
  assert.equal(init.body.get('model'), 'gpt-image-2.5')
  const images = init.body.getAll('image[]')
  assert.equal(images.length, 3)
  assert.ok(images.every((image) => image instanceof Blob && image.type === 'image/png'))
})

test('manual URL changes drop the issued key and manual keys lose the connection marker', () => {
  const { gpt } = connectedConfig(DEFAULT_API_CONFIG, settings.baseUrl, 'example-key', identity).providers
  const address = { baseUrl: 'https://another.example/v1' }
  assert.deepEqual(gptEndpointPatch(gpt, address), { ...address, apiKey: '', anselConnected: false, anselIdentity: undefined })
  assert.deepEqual(gptEndpointPatch(gpt, { apiKey: 'manual' }), { apiKey: 'manual', anselConnected: false, anselIdentity: undefined })
  assert.deepEqual(gptEndpointPatch(gpt, { model: 'gpt-image-2' }), { model: 'gpt-image-2' })
  assert.equal(gptEndpointPatch(DEFAULT_API_CONFIG.providers.gpt, address), address)
})

test('disconnect resets managed GPT fields, preserves other preferences and ignores manual keys', () => {
  const config = connectedConfig(DEFAULT_API_CONFIG, settings.baseUrl, 'example-key', identity)
  assert.deepEqual(disconnectAnsel(config), DEFAULT_API_CONFIG)
  config.gptParams.size = '1024x1024'
  config.providers.gpt.customModel = 'saved-model'
  const next = disconnectAnsel(config)
  assert.deepEqual(next.providers.gpt, { ...DEFAULT_API_CONFIG.providers.gpt, customModel: 'saved-model' })
  assert.equal(next.gptParams.endpointMode, DEFAULT_API_CONFIG.gptParams.endpointMode)
  assert.equal(next.gptParams.size, '1024x1024')
  assert.equal(next.providers.gemini, config.providers.gemini)
  assert.equal(anselIdentity(next.providers.gpt), null)
  const switched = disconnectAnsel({ ...config, activeProvider: 'qwen', useProxy: true })
  assert.equal(switched.activeProvider, 'qwen')
  assert.equal(switched.useProxy, true)
  next.providers.gpt.apiKey = 'manual-key'
  assert.equal(disconnectAnsel(next), next)
})
