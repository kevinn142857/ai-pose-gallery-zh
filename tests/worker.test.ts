import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import worker from '../worker'
import { PROVIDER_META } from '../src/services/aiGenerator'

const site = 'https://pose.example.com'
const gateway = 'https://gateway.example.com'
const login = 'https://login.example.com'

function setup(t: TestContext, origins?: string, reply = () => new Response('已转发')) {
  const assets = t.mock.fn(async (_request: Request) => new Response('静态资源'))
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) => reply())
  const env = { ASSETS: { fetch: assets }, PROXY_ALLOWED_ORIGINS: origins }
  const proxy = (target: string, method = 'GET') => worker.fetch(new Request(site + '/api/proxy', {
    method,
    headers: { 'x-target-url': target },
    body: method === 'POST' ? '请求内容' : undefined,
  }), env)
  return { assets, upstream, env, proxy }
}

test('静态请求原样交给 ASSETS，不访问上游', async (t) => {
  const { assets, upstream, env } = setup(t)
  const request = new Request(site + '/og-cover.jpg')
  const response = await worker.fetch(request, env)
  assert.equal(await response.text(), '静态资源')
  assert.equal(assets.mock.callCount(), 1)
  assert.equal(assets.mock.calls[0].arguments[0], request)
  assert.equal(upstream.mock.callCount(), 0)
})

test('代理转发 GET 和 POST，追加精确来源时仍保留默认名单', async (t) => {
  const { assets, upstream, proxy } = setup(t, `${login},${gateway}`)
  const targets = [PROVIDER_META.gpt.defaultBaseUrl + '/models', login + '/userinfo', gateway + '/v1/key/exchange']
  for (const [index, target] of targets.entries()) {
    const method = index === 0 ? 'GET' : 'POST'
    const response = await proxy(target, method)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), '已转发')
    const [url, init] = upstream.mock.calls[index].arguments
    assert.equal(url, target)
    assert.equal(init?.method, method)
    assert.equal(await new Response(init?.body).text(), method === 'GET' ? '' : '请求内容')
  }
  assert.equal(assets.mock.callCount(), 0)
  assert.equal(upstream.mock.callCount(), targets.length)
})

test('代理对其他方法返回 405，不请求静态资源或上游', async (t) => {
  const { assets, upstream, proxy } = setup(t, gateway)
  for (const method of ['HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    assert.equal((await proxy(gateway, method)).status, 405)
  }
  assert.equal(assets.mock.callCount(), 0)
  assert.equal(upstream.mock.callCount(), 0)
})

test('名单外、伪造前缀、不同协议或端口、带凭据的目标均拒绝转发', async (t) => {
  const { assets, upstream, proxy } = setup(t, gateway)
  for (const target of [
    login, gateway + '.evil.test', 'https://sub.gateway.example.com', gateway + ':8443',
    'http://gateway.example.com', 'https://user@gateway.example.com', gateway + '@evil.test',
  ]) {
    assert.equal((await proxy(target)).status, 403, target)
  }
  assert.equal(upstream.mock.callCount(), 0)
  assert.equal(assets.mock.callCount(), 0)
  assert.equal((await proxy(gateway + ':443/v1')).status, 200)
})

test('通配规则限定子域名边界与端口，不放行根域或伪造后缀', async (t) => {
  const { upstream, proxy } = setup(t, 'https://*.example.com:8443')
  for (const target of [
    'https://example.com:8443', 'https://fakeexample.com:8443', gateway + '.evil.test:8443',
    gateway, 'http://gateway.example.com:8443',
  ]) {
    assert.equal((await proxy(target)).status, 403, target)
  }
  assert.equal(upstream.mock.callCount(), 0)
  assert.equal((await proxy(gateway + ':8443/v1')).status, 200)
})

test('上游跳转返回 502，不跟随或向客户端透传 Location', async (t) => {
  const { upstream, proxy } = setup(t, gateway, () => Response.redirect('https://evil.test/', 307))
  const response = await proxy(gateway, 'POST')
  assert.equal(response.status, 502)
  assert.equal(response.headers.has('location'), false)
  assert.equal(upstream.mock.callCount(), 1)
  assert.equal(upstream.mock.calls[0].arguments[1]?.redirect, 'manual')
})
