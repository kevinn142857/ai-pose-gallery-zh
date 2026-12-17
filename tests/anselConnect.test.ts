import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  anselIdentity, anselSettings, authorizationUrl, beginAnselConnect, connectedConfig,
  disconnectAnsel, finishAnselConnect, gptEndpointPatch,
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
const responses = [
  { access_token: 'test-access', id_token: 'test-id', refresh_token: 'test-refresh', token_type: 'Bearer' },
  { ...identity, sub: 'user-id', email_verified: true },
  { data: { key: 'example-key', key_id: 'key-id', issuance_id: 'issuance-id' } },
]

async function authorize() {
  const storage = new Map<string, string>()
  const location = { origin, href: callback, assign(url: string | URL) { this.href = String(url) } }
  const history = {
    state: { index: 2 },
    replaceState(state: unknown, _unused: string, url?: string | URL | null) {
      assert.equal(state, this.state)
      location.href = String(url)
    },
  }
  const browser = {
    location, history, crypto: globalThis.crypto,
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    },
  }
  await beginAnselConnect(settings, browser)
  const url = new URL(location.href)
  const state = url.searchParams.get('state')!
  location.href = callback + '?code=one-use&state=' + state
  const writes: ApiConfig[] = []
  const update = (change: (prev: ApiConfig) => ApiConfig) => { writes.push(change(DEFAULT_API_CONFIG)) }
  return { storage, browser, url, state, writes, update }
}

test('hide login without both HTTPS endpoints and a client ID, normalize gateway and display name', () => {
  assert.equal(anselSettings({}), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_CLIENT_ID: undefined }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_CLIENT_ID: '  ' }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_LOGIN_URL: ' ' }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_API_URL: undefined }), null)
  assert.equal(anselSettings({ ...env, VITE_ANSEL_API_URL: 'http://api.example' }), null)
  assert.equal(settings.name, 'Ansel')
  assert.equal(settings.baseUrl, 'https://api.example/v1')
  const custom = anselSettings({ ...env, VITE_ANSEL_API_URL: 'https://api.example/v1/', VITE_ANSEL_NAME: ' Demo ' })
  assert.deepEqual(custom, { ...settings, name: 'Demo' })
})

test('authorization uses the exact settings callback, independent random state and S256 PKCE', async () => {
  const { storage, url, state } = await authorize()
  assert.equal(url.origin + url.pathname, 'https://login.example/oauth/authorize')
  assert.equal(storage.size, 1)
  const pending = JSON.parse([...storage.values()][0])
  assert.match(pending.verifier, /^[\w-]{43}$/)
  assert.match(state, /^[\w-]{43}$/)
  assert.equal(state, pending.state)
  assert.notEqual(state, pending.verifier)
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: 'gallery',
    response_type: 'code',
    redirect_uri: callback,
    scope: 'openid profile email gateway.key',
    code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state,
  })
  const ipv6 = new URL(authorizationUrl(settings, 'http://[::1]:8080', 'challenge', 'state'))
  assert.equal(ipv6.searchParams.get('redirect_uri'), 'http://[::1]:8080/settings')
})

test('missing, mismatched or duplicate state rejects before exchange and consumes the session', async () => {
  for (const suffix of ['', '&state=wrong', '&state=wrong&state=other']) {
    const { storage, browser, writes, update } = await authorize()
    browser.location.href = callback + '?code=one-use' + suffix
    let calls = 0
    const result = await finishAnselConnect(settings, browser, update, async () => {
      calls++
      return Response.json({})
    })
    assert.equal(result, 'invalid_state')
    assert.equal(calls, 0)
    assert.equal(storage.size, 0)
    assert.equal(browser.location.href, callback)
    assert.deepEqual(writes, [])
  }
})

test('access_denied and other OAuth errors never exchange a code and remove only callback parameters', async () => {
  for (const error of ['access_denied', 'server_error']) {
    const { storage, browser, state, writes, update } = await authorize()
    browser.location.href = callback + '?tab=gpt&error=' + error + '&state=' + state + '&error_description=detail#keep'
    let calls = 0
    const result = await finishAnselConnect(settings, browser, update, async () => {
      calls++
      return Response.json({})
    })
    assert.equal(result, error === 'access_denied' ? 'denied' : 'failed')
    assert.equal(browser.location.href, callback + '?tab=gpt#keep')
    assert.equal(storage.size, 0)
    assert.equal(calls, 0)
    assert.deepEqual(writes, [])
  }
})

test('a different registered client cannot finish the pending login', async () => {
  const { browser, update, writes } = await authorize()
  let calls = 0
  const result = await finishAnselConnect({ ...settings, clientId: 'another' }, browser, update, async () => {
    calls++
    return Response.json({})
  })
  assert.equal(result, 'invalid_state')
  assert.equal(calls, 0)
  assert.deepEqual(writes, [])
})

test('exchange, userinfo and key issuance go through smartFetch once and commit a single local record', async (t) => {
  const { storage, browser, url, writes, update } = await authorize()
  const replay = browser.location.href
  const calls: { path: string, init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    assert.equal(writes.length, 0)
    return Response.json(responses[calls.length - 1])
  })
  const first = finishAnselConnect(settings, browser, update)
  assert.equal(storage.size, 0)
  assert.equal(browser.location.href, callback)
  assert.equal(await finishAnselConnect(settings, browser, update), 'idle')
  assert.equal(await first, 'connected')
  browser.location.href = replay
  assert.equal(await finishAnselConnect(settings, browser, update), 'invalid_state')
  assert.deepEqual(calls.map(({ path, init }) => [path, init.method, new Headers(init.headers).get('x-target-url')]), [
    ['/api/proxy', 'POST', 'https://login.example/oauth/token'],
    ['/api/proxy', 'GET', 'https://login.example/userinfo'],
    ['/api/proxy', 'POST', 'https://api.example/v1/key/exchange'],
  ])
  const [token, userinfo, exchange] = calls.map(({ init }) => init)
  const headers = new Headers(token.headers)
  assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded')
  assert.equal(headers.has('authorization'), false)
  const form = Object.fromEntries(new URLSearchParams(String(token.body)))
  assert.deepEqual(form, {
    grant_type: 'authorization_code', code: 'one-use', redirect_uri: callback,
    client_id: 'gallery', code_verifier: form.code_verifier,
  })
  assert.equal(createHash('sha256').update(form.code_verifier).digest('base64url'), url.searchParams.get('code_challenge'))
  for (const init of [userinfo, exchange]) {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-access')
    assert.equal(init.body, undefined)
  }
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
  assert.equal(storage.size, 0)
  assert.equal(browser.location.href, callback)
})

test('the proxy requires both configured origins and forwards only the intended credentials', async (t) => {
  const { browser, writes, update } = await authorize()
  const targets: string[] = []
  t.mock.method(globalThis, 'fetch', async (target: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    assert.equal(headers.has('cookie'), false)
    assert.equal(headers.has('x-target-url'), false)
    assert.equal(headers.get('authorization'), targets.length ? 'Bearer test-access' : null)
    if (targets.length === 0) {
      assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded')
      assert.equal(new URLSearchParams(await new Response(init.body).text()).get('client_id'), settings.clientId)
    }
    targets.push(target)
    return Response.json(responses[targets.length - 1])
  })
  const result = await finishAnselConnect(settings, browser, update, async (target, init, useProxy) => {
    assert.equal(useProxy, true)
    const headers = new Headers(init.headers)
    headers.set('x-target-url', target)
    headers.set('cookie', 'local-only=true')
    const request = new Request(origin + '/api/proxy', { ...init, headers })
    assert.equal((await handleProxy({ request: request.clone() })).status, 403)
    const response = await handleProxy({ request, env: { PROXY_ALLOWED_ORIGINS: 'https://login.example,https://api.example' } })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response
  })
  assert.equal(result, 'connected')
  assert.equal(writes.length, 1)
  assert.deepEqual(targets, ['https://login.example/oauth/token', 'https://login.example/userinfo', 'https://api.example/v1/key/exchange'])
})

for (const [step, endpoint] of ['token', 'userinfo', 'key exchange'].entries()) {
  test(endpoint + ' failure stops all subsequent requests and leaves no partial state', async () => {
    const invalid = [
      { access_token: ' ' },
      { name: ' ', email: identity.email },
      { data: { key: 'incomplete' } },
    ]
    for (const failure of [
      () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
      () => Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '60' } }),
      () => Response.json({ ...responses[step], error: 'invalid_response' }),
      () => Response.json(invalid[step]),
      () => new Response('invalid json'),
      () => { throw new Error('offline') },
    ]) {
      const { storage, browser, writes, update } = await authorize()
      let calls = 0
      const result = await finishAnselConnect(settings, browser, update, async () => {
        const index = calls++
        return index === step ? failure() : Response.json(responses[index])
      })
      assert.equal(result, 'failed')
      assert.equal(calls, step + 1)
      assert.equal(storage.size, 0)
      assert.equal(browser.location.href, callback)
      assert.deepEqual(writes, [])
    }
  })
}

test('declining the optional email scope still allows login without an email address', async () => {
  const { browser, writes, update } = await authorize()
  const replies = [responses[0], { name: identity.name, sub: 'user-id' }, responses[2]]
  assert.equal(await finishAnselConnect(settings, browser, update, async () => Response.json(replies.shift())), 'connected')
  assert.deepEqual(anselIdentity(writes[0].providers.gpt), { name: identity.name, email: '' })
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
