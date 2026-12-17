import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  anselSettings, authorizationUrl, beginAnselConnect, connectedConfig,
  disconnectAnsel, finishAnselConnect, gptEndpointPatch,
} from '../src/services/anselConnect'
import { generateCharacterImage } from '../src/services/aiGenerator'
import { DEFAULT_API_CONFIG, mergeStoredConfig } from '../src/store/studioConfig'
import type { ApiConfig } from '../src/types/gallery'

const env = { VITE_ANSEL_LOGIN_URL: 'https://login.example/', VITE_ANSEL_API_URL: 'https://api.example/' }
const settings = anselSettings(env)!
const origin = 'http://127.0.0.1:5173'
const callback = origin + '/settings'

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

test('hide the button without both HTTPS endpoints and normalize gateway and display name', () => {
  assert.equal(anselSettings({}), null)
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
  assert.equal(url.origin + url.pathname, 'https://login.example/auth')
  assert.equal(storage.size, 1)
  const pending = JSON.parse([...storage.values()][0])
  assert.match(pending.verifier, /^[\w-]{43}$/)
  assert.match(state, /^[\w-]{43}$/)
  assert.equal(state, pending.state)
  assert.notEqual(state, pending.verifier)
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    callback_url: callback,
    code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state,
  })
  const ipv6 = new URL(authorizationUrl(settings.loginUrl, 'http://[::1]:8080', 'challenge', 'state'))
  assert.equal(ipv6.searchParams.get('callback_url'), 'http://[::1]:8080/settings')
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

test('smartFetch exchanges through the same-origin proxy once, then persists only GPT changes and proxy selection', async (t) => {
  const { storage, browser, url, writes, update } = await authorize()
  const replay = browser.location.href
  const calls: { path: string, init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    return Response.json({ key: 'example-key', user_id: 'example-user' })
  })
  const first = finishAnselConnect(settings, browser, update)
  assert.equal(storage.size, 0)
  assert.equal(browser.location.href, callback)
  assert.equal(await finishAnselConnect(settings, browser, update), 'idle')
  assert.equal(await first, 'connected')
  browser.location.href = replay
  assert.equal(await finishAnselConnect(settings, browser, update), 'invalid_state')
  assert.equal(calls.length, 1)
  const [{ path, init }] = calls
  const headers = new Headers(init.headers)
  assert.equal(path, '/api/proxy')
  assert.equal(init.method, 'POST')
  assert.equal(headers.get('x-target-url'), 'https://login.example/api/v1/auth/keys')
  assert.equal(headers.get('content-type'), 'application/json')
  assert.equal(headers.has('authorization'), false)
  const body = JSON.parse(String(init.body))
  assert.deepEqual(body, { code: 'one-use', code_verifier: body.code_verifier, code_challenge_method: 'S256' })
  assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), url.searchParams.get('code_challenge'))
  assert.equal(writes.length, 1)
  const config = mergeStoredConfig(JSON.parse(JSON.stringify(writes[0])))
  assert.equal(config.activeProvider, 'gpt')
  assert.equal(config.useProxy, true)
  assert.equal(config.gptParams.endpointMode, 'images_edits')
  assert.deepEqual(config.providers, {
    ...DEFAULT_API_CONFIG.providers,
    gpt: { baseUrl: 'https://api.example/v1', model: 'gpt-image-2.5', apiKey: 'example-key', customModel: '', anselConnected: true },
  })
  assert.equal(browser.location.href, callback)
})

test('failed, malformed, empty and interrupted exchanges leave no config or pending state', async () => {
  for (const request of [
    async () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    async () => Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '60' } }),
    async () => Response.json({ key: ' ', user_id: 'user' }),
    async () => Response.json({ key: 'incomplete' }),
    async () => new Response('invalid json'),
    async () => { throw new Error('offline') },
  ]) {
    const { storage, browser, writes, update } = await authorize()
    assert.equal(await finishAnselConnect(settings, browser, update, request), 'failed')
    assert.equal(storage.size, 0)
    assert.equal(browser.location.href, callback)
    assert.deepEqual(writes, [])
  }
})

test('generation sends three files to the gateway through the existing proxy', async (t) => {
  const config = connectedConfig(DEFAULT_API_CONFIG, settings.baseUrl, 'example-key')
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
  const { gpt } = connectedConfig(DEFAULT_API_CONFIG, settings.baseUrl, 'example-key').providers
  const address = { baseUrl: 'https://another.example/v1' }
  assert.deepEqual(gptEndpointPatch(gpt, address), { ...address, apiKey: '', anselConnected: false })
  assert.deepEqual(gptEndpointPatch(gpt, { apiKey: 'manual' }), { apiKey: 'manual', anselConnected: false })
  assert.deepEqual(gptEndpointPatch(gpt, { model: 'gpt-image-2' }), { model: 'gpt-image-2' })
  assert.equal(gptEndpointPatch(DEFAULT_API_CONFIG.providers.gpt, address), address)
})

test('disconnect resets managed GPT fields, preserves other preferences and ignores manual keys', async () => {
  const { browser, writes, update } = await authorize()
  await finishAnselConnect(settings, browser, update, async () => Response.json({ key: 'example-key', user_id: 'user' }))
  const [config] = writes
  config.gptParams.size = '1024x1024'
  config.providers.gpt.customModel = 'saved-model'
  const next = disconnectAnsel(config)
  assert.deepEqual(next.providers.gpt, { ...DEFAULT_API_CONFIG.providers.gpt, customModel: 'saved-model' })
  assert.equal(next.gptParams.endpointMode, DEFAULT_API_CONFIG.gptParams.endpointMode)
  assert.equal(next.gptParams.size, '1024x1024')
  assert.equal(next.providers.gemini, config.providers.gemini)
  assert.equal(next.useProxy, config.useProxy)
  next.providers.gpt.apiKey = 'manual-key'
  assert.equal(disconnectAnsel(next), next)
})
