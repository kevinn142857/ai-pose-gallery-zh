import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import React, { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DropdownMenu } from 'radix-ui'
import { AccountItems, AccountTrigger } from '../src/components/studio/AnselUsageMenu'
import { connectedConfig, disconnectAnsel } from '../src/services/anselConnect'
import {
  consoleRequestsUrl, createAnselUsage, formatUsd, parseUsage, usageRecovery, usageView, type UsageState,
} from '../src/services/anselUsage'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { setLang } from '../src/i18n'

const identity = { name: '林晚', email: 'lin@example.com' }
const secret = 'mock-usage-private-key'
const base = 'https://gateway.example.com/team/v1'
const account = connectedConfig(DEFAULT_API_CONFIG, base, secret, identity)
const gpt = account.providers.gpt
const consoleUrl = 'https://console.example.com/workspace/overview?section=requests'
const now = new Date(2026, 11, 25, 7)
const date = (day: number, hour = 8) => new Date(2026, 11, day, hour).toISOString()
const body = {
  data: {
    app_id: 'pose',
    available: { remaining_usd: 3.2, limited_by: 'app_day', resets_at: date(26) },
    daily: { limit_usd: 5, spend_usd: 1.8, remaining_usd: 3.2, resets_at: date(26) },
    today: { from: date(25), spend_usd: 2.9 },
    month: { from: date(1), spend_usd: 12.46 },
    records: [{ requested_at: date(25, 14), model: 'gpt-image-2.5', model_name: 'GPT Image 2.5', model_type: 'image', amount_usd: 0.17 }],
  },
}
function ready(patch: Record<string, unknown> = {}): UsageState {
  const data = parseUsage({ data: { ...body.data, ...patch } })
  assert.ok(data)
  return { status: 'ready', data }
}
function render(state: UsageState, href: string | null = consoleUrl) {
  const view = usageView(state, now)
  const actions = { retry() {}, login() {}, logout() {} }
  const trigger = renderToStaticMarkup(h(DropdownMenu.Root, null, h(AccountTrigger, { identity, view })))
  const menu = renderToStaticMarkup(h(DropdownMenu.Root, { open: true },
    h(DropdownMenu.Content, { forceMount: true },
      h(AccountItems, { identity, view, href, ...actions }))))
  return { trigger, menu, text: menu.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }
}

test('U01 正常余额、日限、月合计、最近五笔、读屏和顶栏容器查询', () => {
  const records = Array.from({ length: 6 }, (_, i) => ({ ...body.data.records[0], model_name: 'Example ' + i }))
  const { trigger, menu, text } = render(ready({ records }))
  assert.match(trigger, /aria-label="林晚 可用 \$3.20"/)
  assert.match(trigger, /hidden .*@\[\d+px\]\/header:inline/)
  assert.doesNotMatch(trigger, />林晚</)
  assert.match(text, /林晚 lin@example.com 可用 \$3.20 今天已花 \$1.80 \/ \$5.00 本月已花 \$12.46/)
  assert.match(menu, /role="progressbar".*aria-valuenow="36"/)
  assert.match(menu, /role="status"/)
  assert.match(menu, /grid-cols-\[1fr_auto_52px\].*gap-2.5.*py-\[5px\]/)
  assert.match(text, /Example 0 14:00 \$0.17.*Example 4/)
  assert.doesNotMatch(text, /Example 5/)
  assert.equal((menu.match(/role="menuitem"/g) || []).length, 2)
})

test('U02 每日用完时金额和进度条都红，恢复时间在今天一行', () => {
  const { trigger, menu, text } = render(ready({
    available: { ...body.data.available, remaining_usd: 0 },
    daily: { ...body.data.daily, spend_usd: 5, remaining_usd: 0 },
  }))
  assert.match(trigger, / text-destructive"/)
  assert.match(menu, / text-destructive"/)
  assert.match(menu, / bg-destructive"/)
  assert.match(menu, /aria-valuenow="100"/)
  assert.match(text, /可用 \$0.00 今天已花 \$5.00 明天 8:00 恢复 本月已花/)
})

for (const reason of ['app_week', 'app_month', 'app_total', 'other']) {
  test('U03 仅金额变红，按需展示恢复时间 ' + reason, () => {
    for (const resets_at of [date(30), null]) {
      const { menu, text } = render(ready({ available: { remaining_usd: -1, limited_by: reason, resets_at } }))
      assert.match(menu, / text-destructive"/)
      assert.doesNotMatch(menu, / bg-destructive"/)
      assert.ok(text.includes(resets_at ? '可用 $0.00 12月30日 8:00 恢复 今天已花' : '可用 $0.00 今天已花'))
    }
    const { menu, text } = render(ready({ available: { ...body.data.available, limited_by: reason, remaining_usd: 0.001 } }))
    assert.doesNotMatch(menu, / (text|bg)-destructive"/)
    assert.doesNotMatch(text, /恢复/)
  })
}

test('U04 钱包阈值严格小于五美分，进度条不变，无充值入口', () => {
  for (const remaining_usd of [0, 0.0499, 0.05]) {
    const { menu, text } = render(ready({ available: { remaining_usd, limited_by: 'wallet', resets_at: null } }))
    assert.equal(menu.includes(' text-destructive"'), remaining_usd < 0.05)
    assert.doesNotMatch(menu, / bg-destructive"/)
    assert.doesNotMatch(text, /充值|恢复/)
  }
})

test('U05 没有消费、没有每日上限、负合计及进度上下界', () => {
  const { text, menu } = render(ready({ daily: null, records: [], month: { from: date(1), spend_usd: -2 } }))
  assert.match(text, /今天已花 \$2.90 本月已花 \$0.00 还没有消费/)
  assert.doesNotMatch(menu, /progressbar/)
  for (const [spend_usd, limit_usd, percent] of [[-1, 5, 0], [6, 5, 100], [0, 0, 0]]) {
    const result = render(ready({ daily: { ...body.data.daily, limit_usd, spend_usd } }))
    assert.ok(result.menu.includes('aria-valuenow="' + percent + '"'))
  }
})

test('U06 初次读取显示骨架和头像', (t) => {
  // tsx 在根 tsconfig 下使用经典 JSX，现有 Skeleton 依赖全局 React。
  Object.defineProperty(globalThis, 'React', { configurable: true, value: React })
  t.after(() => { Reflect.deleteProperty(globalThis, 'React') })
  const { trigger, menu } = render({ status: 'loading' })
  assert.match(trigger, /aria-label="林晚"/)
  assert.doesNotMatch(trigger, /\$/)
  assert.equal((menu.match(/data-slot="skeleton"/g) || []).length, 4)
})

for (const [code, status, message] of [
  [503, 'failed', '余额读取失败 重试'], [401, 'expired', '登录已过期 重新登录'], [404, 'unsupported', ''],
] as const) {
  test('U07 HTTP ' + code + ' 只留头像，菜单操作和退出登录', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response(secret, { status: code }))
    const usage = createAnselUsage(gpt)!
    t.after(usage.start())
    await setImmediate()
    assert.deepEqual(usage.getSnapshot(), { status })
    const { trigger, menu, text } = render(usage.getSnapshot())
    assert.doesNotMatch(trigger, /\$/)
    assert.match(trigger, /aria-label="林晚"/)
    assert.equal(text, ['林晚 lin@example.com', message, code === 404 ? '' : '全部记录', '退出登录'].filter(Boolean).join(' '))
    assert.equal((menu.match(/role="menuitem"/g) || []).length, code === 404 ? 1 : 3)
    assert.doesNotMatch(menu, /<button|mock-usage-private-key/)
    if (code === 404) assert.doesNotMatch(menu, /href=|skeleton/)
  })
}

test('U08 控制台只接受 HTTPS 基址，外链可键盘操作', () => {
  for (const input of [undefined, ' ', 'bad', 'http://a', 'https://user:pw@a', 'https://a?q', 'https://a#hash']) {
    assert.equal(consoleRequestsUrl(input), null)
  }
  assert.equal(consoleRequestsUrl(' https://console.example.com/// '), consoleUrl)
  assert.equal(consoleRequestsUrl('https://example.com/a/'), 'https://example.com/a/workspace/overview?section=requests')
  const { menu } = render(ready())
  const link = menu.match(/<a [^>]+>/)?.[0] || ''
  assert.match(link, /role="menuitem"/)
  assert.ok(link.includes('href="' + consoleUrl + '"'))
  assert.match(link, /target="_blank" rel="noopener noreferrer"/)
  assert.doesNotMatch(render(ready(), null).menu, /全部记录|<a /)
})

test('U09 美元取整、十进制边界、负数和不到一美分', () => {
  for (const [n, rounded, available] of [
    [-1, '$0.00', '$0.00'], [0, '$0.00', '$0.00'], [0.00999, '<$0.01', '<$0.01'],
    [0.01, '$0.01', '$0.01'], [0.29, '$0.29', '$0.29'], [1.005, '$1.01', '$1.00'],
    [2.675, '$2.68', '$2.67'], [0.019999999999999997, '$0.02', '$0.01'],
  ] as const) {
    assert.equal(formatUsd(n), rounded)
    assert.equal(formatUsd(n, true), available)
  }
  const { text, trigger } = render(ready({ available: { ...body.data.available, remaining_usd: 0.019 } }))
  assert.match(text, /可用 \$0.01/)
  assert.match(trigger, /\$0.01/)
})

test('U10 本地跨年、今天/昨天/更早及三种语言的完整恢复句，不显示年份', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  t.after(() => setLang('zh'))
  for (const [lang, time, yesterday, past, today, tomorrow, later] of [
    ['zh', '8:00', '昨天', '12月23日', '8:00 恢复', '明天 8:00 恢复', '12月30日 8:00 恢复'],
    ['en', '8:00 AM', 'Yesterday', 'Dec 23', 'Resets at 8:00 AM', 'Resets tomorrow 8:00 AM', 'Resets Dec 30, 8:00 AM'],
    ['th', '8:00 น.', 'เมื่อวาน', '23 ธ.ค.', 'รีเซ็ตเวลา 8:00 น.', 'รีเซ็ตพรุ่งนี้เวลา 8:00 น.', 'รีเซ็ตวันที่ 30 ธ.ค. เวลา 8:00 น.'],
  ] as const) {
    await setLang(lang)
    const records = [25, 24, 23].map(day => ({ ...body.data.records[0], requested_at: date(day) }))
    for (const [day, label] of [[25, today], [26, tomorrow], [30, later]] as const) {
      const view = usageView(ready({ records, available: { limited_by: 'app_month', remaining_usd: 0, resets_at: date(day) } }), now)
      assert.equal(view.status, 'ready')
      assert.equal(view.reset, label)
      assert.deepEqual(view.records.map(r => r.time), [time, yesterday, past])
    }
    const yearEnd = usageView(ready({ available: { limited_by: 'app_day', remaining_usd: 0, resets_at: date(32) } }), new Date(2026, 11, 31, 23, 59))
    assert.equal(yearEnd.status, 'ready')
    assert.equal(yearEnd.reset, tomorrow)
    const jan = usageView(ready({ records: [{ ...records[0], requested_at: date(31, 23) }] }), new Date(2027, 0, 1, 0, 1))
    assert.equal(jan.status, 'ready')
    assert.equal(jan.records[0].time, yesterday)
  }
})

test('U11 响应缺字段、无穷大、非法日期、类型或枚举都读取失败', async (t) => {
  function checkFields(obj: Record<string, unknown>) {
    for (const [k, v] of Object.entries(obj)) {
      // 界面不用模型类型，网关查不到时会返回空字符串。
      if (k === 'model_type') continue
      delete obj[k]
      assert.equal(parseUsage(body), null, k)
      if (typeof v === 'number') {
        for (const invalid of ['1', Infinity, NaN, -Infinity, null]) {
          obj[k] = invalid
          assert.equal(parseUsage(body), null, k)
        }
      }
      obj[k] = v
    }
  }
  for (const obj of [body, body.data, body.data.daily, body.data.available, body.data.today, body.data.month, body.data.records[0]]) checkFields(obj)
  for (const patch of [{ records: [null] }, { records: {} }, { daily: false }, { available: { ...body.data.available, limited_by: 'bad' } },
    { today: { from: 'bad', spend_usd: 1 } }, { available: { ...body.data.available, resets_at: 0 } }]) {
    assert.equal(parseUsage({ data: { ...body.data, ...patch } }), null)
  }
  assert.ok(parseUsage({ data: { ...body.data, records: [{ ...body.data.records[0], model_type: '' }] } }))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: {} }))
  const usage = createAnselUsage(gpt)!
  t.after(usage.start())
  await setImmediate()
  assert.deepEqual(usage.getSnapshot(), { status: 'failed' })
})

function pendingReads(t: TestContext) {
  const pending: ((response: Response) => void)[] = []
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => pending.push(resolve)))
  return pending
}

test('U12 StrictMode、开菜单、刷新保留、重复读取乱序、失败和重试恢复', async (t) => {
  const pending = pendingReads(t)
  const usage = createAnselUsage(gpt)!
  usage.start()()
  t.after(usage.start())
  await setImmediate()
  assert.equal(pending.length, 1)
  pending[0](Response.json(body))
  await setImmediate()
  const previous = usage.getSnapshot()
  assert.equal(previous.status, 'ready')
  void usage.refresh()
  void usage.refresh()
  assert.equal(usage.getSnapshot(), previous)
  pending[2](new Response(null, { status: 503 }))
  await setImmediate()
  pending[1](Response.json(body))
  await setImmediate()
  assert.deepEqual(usage.getSnapshot(), { status: 'failed' })
  void usage.refresh()
  pending[3](Response.json(body))
  await setImmediate()
  assert.deepEqual(usage.getSnapshot(), previous)
})

test('U13 换密钥首帧、退出及旧账号的迟到结果', async (t) => {
  const pending = pendingReads(t)
  const first = createAnselUsage(gpt)!
  const stop = first.start()
  await setImmediate()
  pending[0](Response.json(body))
  await setImmediate()
  assert.equal(first.getSnapshot().status, 'ready')
  void first.refresh()
  stop()
  const second = createAnselUsage({ ...gpt, apiKey: 'new-key' })!
  assert.deepEqual(second.getSnapshot(), { status: 'loading' })
  const logout = second.start()
  await setImmediate()
  pending[1](Response.json(body))
  await setImmediate()
  assert.equal(first.getSnapshot().status, 'loading')
  assert.equal(second.getSnapshot().status, 'loading')
  logout()
  pending[2](Response.json(body))
  await setImmediate()
  assert.equal(second.getSnapshot().status, 'loading')
  assert.equal(createAnselUsage(disconnectAnsel(account).providers.gpt), null)
})

test('U14 仅 Ansel 生成成功立即刷新并延后五秒一次，连续成功重计时，退出清理', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json(body))
  assert.equal(createAnselUsage({ ...gpt, anselConnected: false }), null)
  assert.equal(createAnselUsage({ ...gpt, anselIdentity: undefined }), null)
  const usage = createAnselUsage(gpt)!
  const stop = usage.start()
  await setImmediate()
  usage.generated('pixai')
  usage.generated('gemini')
  assert.equal(requests.mock.callCount(), 1)
  usage.generated('gpt')
  assert.equal(requests.mock.callCount(), 2)
  t.mock.timers.tick(4999)
  assert.equal(requests.mock.callCount(), 2)
  t.mock.timers.tick(1)
  assert.equal(requests.mock.callCount(), 3)
  usage.generated('gpt')
  t.mock.timers.tick(3000)
  usage.generated('gpt')
  t.mock.timers.tick(4999)
  assert.equal(requests.mock.callCount(), 5)
  t.mock.timers.tick(1)
  t.mock.timers.tick(60000)
  assert.equal(requests.mock.callCount(), 6)
  usage.generated('gpt')
  stop()
  usage.generated('gpt')
  t.mock.timers.tick(5000)
  assert.equal(requests.mock.callCount(), 7)
})

test('U15 代理 GET 只在授权头传密钥，响应、异常不进错误文字、日志和存储', async (t) => {
  const writes: unknown[] = []
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    const write = (...args: unknown[]) => writes.push(args)
    Object.defineProperty(globalThis, name, { configurable: true, value: { setItem: write, open: write } })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  for (const fn of ['log', 'warn', 'error', 'info', 'debug'] as const) t.mock.method(console, fn, (...args) => writes.push(args))
  const requests: Request[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    requests.push(new Request('https://pose.example.com' + path, init))
    if (requests.length === 1) return Response.json(body)
    if (requests.length === 2) return new Response(secret, { status: 403 })
    if (requests.length === 3) return new Response(secret)
    throw new Error(secret)
  })
  const usage = createAnselUsage(gpt)!
  t.after(usage.start())
  await setImmediate()
  assert.equal(usage.getSnapshot().status, 'ready')
  assert.ok(!JSON.stringify(usage.getSnapshot()).includes(secret))
  for (let i = 0; i < 3; i++) {
    await usage.refresh()
    assert.deepEqual(usage.getSnapshot(), { status: 'failed' })
  }
  assert.equal(requests.length, 4)
  for (const request of requests) {
    assert.equal(request.url, 'https://pose.example.com/api/proxy')
    assert.equal(request.method, 'GET')
    assert.equal(request.body, null)
    assert.deepEqual(Object.fromEntries(request.headers), { authorization: 'Bearer ' + secret, 'x-target-url': base + '/app/usage?limit=5' })
  }
  assert.deepEqual(writes, [])
})

test('U16 登录后读取一次，每次打开菜单再读一次，关菜单和取消订阅不读取', async (t) => {
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json(body))
  assert.equal(createAnselUsage(DEFAULT_API_CONFIG.providers.gpt), null)
  const usage = createAnselUsage(account.providers.gpt)!
  const listener = t.mock.fn()
  const unsubscribe = usage.subscribe(listener)
  t.after(usage.start())
  await setImmediate()
  assert.equal(requests.mock.callCount(), 1)
  assert.equal(listener.mock.callCount(), 1)
  usage.onOpenChange(true)
  usage.onOpenChange(false)
  await setImmediate()
  assert.equal(requests.mock.callCount(), 2)
  assert.equal(listener.mock.callCount(), 2)
  unsubscribe()
  usage.onOpenChange(true)
  await setImmediate()
  assert.equal(requests.mock.callCount(), 3)
  assert.equal(listener.mock.callCount(), 2)
})

test('U17 每日限额的剩余与可用不同时以可用为准，记录不到一美分', () => {
  const { menu, text } = render(ready({
    available: { remaining_usd: 0.004, limited_by: 'app_day', resets_at: date(26) },
    daily: { ...body.data.daily, remaining_usd: 0 },
    records: [{ ...body.data.records[0], amount_usd: 0.002 }],
  }))
  assert.doesNotMatch(menu, / (bg|text)-destructive"|恢复/)
  assert.match(text, /可用 &lt;\$0.01 今天已花 \$1.80 \/ \$5.00/)
  assert.match(text, /14:00 &lt;\$0.01/)
})

test('U18 重试和重新登录阻止 Radix 关闭菜单，只调用对应操作', (t) => {
  const retry = t.mock.fn()
  const login = t.mock.fn()
  for (const status of ['failed', 'expired'] as const) {
    const event = new Event('menu.itemSelect', { cancelable: true })
    const action = usageRecovery(status, retry, login)
    action.onSelect(event)
    assert.ok(event.defaultPrevented)
    assert.equal(retry.mock.callCount(), 1)
    assert.equal(login.mock.callCount(), status === 'expired' ? 1 : 0)
  }
})
