import { getLang, t } from '@/i18n'
import type { ImageProviderId } from '@/types/gallery'
import { smartFetch } from './aiGenerator'
import { anselIdentity, httpsBase, type AnselEndpoint } from './anselConnect'

export function consoleRequestsUrl(value?: string) {
  const base = httpsBase(value)
  return base ? base + '/workspace/overview?section=requests' : null
}

const limits = ['wallet', 'app_day', 'app_week', 'app_month', 'app_total', 'other'] as const
interface UsageRecord {
  requested_at: string
  model: string
  model_name: string
  amount_usd: number
}
interface Usage {
  app_id: string
  available: { remaining_usd: number; limited_by: typeof limits[number]; resets_at: string | null }
  daily: { limit_usd: number; spend_usd: number; remaining_usd: number; resets_at: string | null } | null
  today: { from: string; spend_usd: number }
  month: { from: string; spend_usd: number }
  records: UsageRecord[]
}

export type UsageState =
  | { status: 'loading' | 'failed' | 'expired' | 'unsupported' }
  | { status: 'ready'; data: Usage }

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function timestamp(value: unknown) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
}

function validAvailable(value: unknown): value is Usage['available'] {
  return object(value) && Number.isFinite(value.remaining_usd) &&
    limits.some(reason => reason === value.limited_by) &&
    (value.resets_at === null || timestamp(value.resets_at))
}

function validDaily(value: unknown): value is Usage['daily'] {
  return value === null || (object(value) && Number.isFinite(value.limit_usd) &&
    Number.isFinite(value.spend_usd) && Number.isFinite(value.remaining_usd) &&
    (value.resets_at === null || timestamp(value.resets_at)))
}

function period(value: unknown): value is Usage['today'] {
  return object(value) && timestamp(value.from) && Number.isFinite(value.spend_usd)
}

function record(value: unknown): value is UsageRecord {
  return object(value) && timestamp(value.requested_at) && nonEmpty(value.model) &&
    nonEmpty(value.model_name) && Number.isFinite(value.amount_usd)
}

export function parseUsage(body: unknown): Usage | null {
  if (!object(body) || !object(body.data)) return null
  const { app_id, available, daily, today, month, records } = body.data
  if (!nonEmpty(app_id) || !validAvailable(available) || !validDaily(daily) ||
      !period(today) || !period(month) || !Array.isArray(records) || !records.every(record)) return null
  return { app_id, available, daily, today, month, records }
}

async function readUsage(baseUrl: string, apiKey: string): Promise<UsageState> {
  try {
    const response = await smartFetch(baseUrl.replace(/\/+$/, '') + '/app/usage?limit=5', {
      method: 'GET', headers: { Authorization: 'Bearer ' + apiKey },
    }, true)
    if (response.status === 404) return { status: 'unsupported' }
    if (response.status === 401) return { status: 'expired' }
    if (response.ok) {
      const data = parseUsage(await response.json())
      if (data) return { status: 'ready', data }
    }
  } catch {
    // 不把网络异常或响应体传给界面。
  }
  return { status: 'failed' }
}

// 每次换钥都创建独立实例。已开始的生成也只会通知它启动时的实例。
export function createAnselUsage(gpt: AnselEndpoint) {
  const identity = anselIdentity(gpt)
  if (!identity) return null
  const { baseUrl, apiKey } = gpt
  let state: UsageState = { status: 'loading' }
  let active = false
  let sequence = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  async function refresh() {
    if (!active) return
    const id = ++sequence
    const result = await readUsage(baseUrl, apiKey)
    if (id !== sequence) return
    state = result
    listeners.forEach(listener => listener())
  }

  return {
    identity,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start() {
      active = true
      // StrictMode 会同步清理后再挂载，只有最后一次挂载会发出请求。
      const id = ++sequence
      queueMicrotask(() => { if (id === sequence) void refresh() })
      return () => {
        active = false
        sequence++
        clearTimeout(timer)
        state = { status: 'loading' }
      }
    },
    refresh,
    onOpenChange(open: boolean) {
      if (open) void refresh()
    },
    generated(provider: ImageProviderId) {
      if (!active || provider !== 'gpt') return
      void refresh()
      clearTimeout(timer)
      timer = setTimeout(refresh, 5000)
    },
  }
}

export type AnselUsage = NonNullable<ReturnType<typeof createAnselUsage>>

const usd = { style: 'currency', currency: 'USD', useGrouping: false } as const
const rounded = new Intl.NumberFormat('en-US', usd)
const floored = new Intl.NumberFormat('en-US', { ...usd, roundingMode: 'floor' })

export function formatUsd(value: number, available = false) {
  if (value <= 0) return '$0.00'
  if (value < 0.01) return '<$0.01'
  return (available ? floored : rounded).format(value)
}

function usageDates(now: Date) {
  const time = new Intl.DateTimeFormat(getLang(), { hour: 'numeric', minute: '2-digit' })
  const date = new Intl.DateTimeFormat(getLang(), { month: 'short', day: 'numeric' })
  // 按本地日历跨日，不假设每一天都有 24 小时。
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).toDateString()
  return {
    reset(value: string) {
      const when = new Date(value)
      const clock = time.format(when)
      if (when.toDateString() === day(0)) return t('{time} 恢复', { time: clock })
      if (when.toDateString() === day(1)) return t('明天 {time} 恢复', { time: clock })
      return t('{date} {time} 恢复', { date: date.format(when), time: clock })
    },
    record(value: string) {
      const when = new Date(value)
      if (when.toDateString() === day(0)) return time.format(when)
      if (when.toDateString() === day(-1)) return t('昨天')
      return date.format(when)
    },
  }
}

export function usageView(state: UsageState, now = new Date()) {
  if (state.status !== 'ready') return state
  const { available, daily, today, month, records } = state.data
  const { remaining_usd, limited_by, resets_at } = available
  const exhausted = limited_by !== 'wallet' && remaining_usd <= 0
  const dailyFull = exhausted && limited_by === 'app_day'
  const dates = usageDates(now)
  const spend = formatUsd((daily ?? today).spend_usd)
  const percent = daily && daily.limit_usd > 0 ? 100 * (daily.spend_usd / daily.limit_usd) : 0
  return {
    status: 'ready' as const,
    amount: formatUsd(remaining_usd, true),
    red: exhausted || (limited_by === 'wallet' && remaining_usd < 0.05),
    dailyFull,
    reset: exhausted && resets_at ? dates.reset(resets_at) : null,
    progress: daily ? Math.min(100, Math.max(0, percent)) : null,
    today: daily && !dailyFull ? spend + ' / ' + formatUsd(daily.limit_usd) : spend,
    month: formatUsd(month.spend_usd),
    records: records.slice(0, 5).map(item => ({
      model: item.model_name, time: dates.record(item.requested_at), amount: formatUsd(item.amount_usd),
    })),
  }
}

export type UsageView = ReturnType<typeof usageView>

export function usageRecovery(status: 'failed' | 'expired', retry: () => void, login: () => void) {
  const expired = status === 'expired'
  return {
    message: expired ? t('登录已过期') : t('余额读取失败'),
    label: expired ? t('重新登录') : t('重试'),
    onSelect(event: Event) {
      event.preventDefault()
      if (expired) login()
      else retry()
    },
  }
}
