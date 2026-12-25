import * as React from 'react'
import { ArrowUpRightIcon, LogOutIcon, ReceiptTextIcon } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { t } from '@/i18n'
import { cn } from '@/lib/utils'
import { usageRecovery, type UsageView } from '@/services/anselUsage'
import type { AnselIdentity } from '@/types/gallery'

interface AccountProps {
  identity: AnselIdentity
  view: UsageView
}

export function AccountTrigger({ identity, view }: AccountProps) {
  const label = view.status === 'ready'
    ? t('{name} 可用 {amount}', { name: identity.name, amount: view.amount })
    : identity.name
  return (
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost" size="icon-sm" aria-label={label} title={label}
        className={view.status === 'ready' ? '@[340px]/header:w-auto @[340px]/header:gap-1.5 @[340px]/header:border-0 @[340px]/header:px-1.5' : undefined}
      >
        <Avatar size="sm" aria-hidden="true">
          <AvatarFallback className="bg-primary text-primary-foreground">
            {Array.from(identity.name)[0]}
          </AvatarFallback>
        </Avatar>
        {view.status === 'ready' && (
          <span className={cn('hidden max-w-18 truncate tabular-nums @[340px]/header:inline @sm/header:max-w-32', view.red && 'text-destructive')}>
            {view.amount}
          </span>
        )}
      </Button>
    </DropdownMenuTrigger>
  )
}

const small = 'text-xs leading-4 text-muted-foreground'
const row = 'flex items-baseline justify-between gap-3'

function UsageDetails({ view }: { view: Extract<UsageView, { status: 'ready' }> }) {
  return (
    <>
      <div className="p-2 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className={small}>{t('可用')}</div>
            <div className={cn('text-xl leading-7 font-semibold', view.red && 'text-destructive')}>{view.amount}</div>
          </div>
          {!view.dailyFull && view.reset && <span className={cn(small, 'text-right')}>{view.reset}</span>}
        </div>
        {view.progress !== null && (
          <div
            role="progressbar" aria-label={t('今天已花')} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={view.progress} className="mt-2.5 mb-1.5 h-1 overflow-hidden rounded-[2px] bg-muted"
          >
            <div className={cn('h-full rounded-[2px]', view.dailyFull ? 'bg-destructive' : 'bg-foreground')} style={{ width: view.progress + '%' }} />
          </div>
        )}
        <div className={cn(row, small, view.progress === null && 'mt-2.5')}>
          {view.dailyFull ? (
            <>
              <span className="whitespace-nowrap">{t('今天已花 {amount}', { amount: view.today })}</span>
              <span className="text-right">{view.reset}</span>
            </>
          ) : (
            <><span>{t('今天已花')}</span><span>{view.today}</span></>
          )}
        </div>
        <div className={cn(row, small, 'mt-1')}>
          <span>{t('本月已花')}</span><span>{view.month}</span>
        </div>
      </div>
      <DropdownMenuSeparator />
      {view.records.length === 0 ? (
        <div className={cn(small, 'p-2')}>{t('还没有消费')}</div>
      ) : (
        <ul className="px-2 py-1 text-sm leading-5 tabular-nums">
          {view.records.map((record, index) => (
            <li key={index} className="grid grid-cols-[1fr_auto_52px] items-baseline gap-2.5 py-[5px]">
              <span className="min-w-0 truncate">{record.model}</span>
              <span className={small}>{record.time}</span>
              <span className="justify-self-end text-right">{record.amount}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

interface ItemsProps extends AccountProps {
  href: string | null
  retry: () => void
  login: () => void
  logout: () => void
  descriptionId?: string
}

function UsageContent({ view, retry, login, descriptionId }: ItemsProps) {
  if (view.status === 'loading') {
    return (
      <div className="p-2" aria-busy="true">
        <Skeleton className="h-3 w-9 rounded" />
        <Skeleton className="mt-2 h-5 w-21 rounded" />
        <Skeleton className="mt-3 mb-2.5 h-1 rounded" />
        <Skeleton className="h-3 rounded" />
      </div>
    )
  }
  if (view.status === 'ready') {
    return <div id={descriptionId} role="status"><UsageDetails view={view} /></div>
  }
  if (view.status === 'unsupported') return null
  const action = usageRecovery(view.status, retry, login)
  return (
    <div className="flex items-center justify-between gap-3 p-2">
      <span id={descriptionId} role="status" className={small}>{action.message}</span>
      <DropdownMenuItem
        className="h-7 shrink-0 rounded-md border px-2.5 text-[13px] font-medium"
        onSelect={action.onSelect}
      >
        {action.label}
      </DropdownMenuItem>
    </div>
  )
}

export function AccountItems(props: ItemsProps) {
  const { identity, view, href, logout } = props
  return (
    <React.Fragment>
      <DropdownMenuLabel className="[overflow-wrap:anywhere]">
        <div className={cn('text-sm text-foreground', view.status !== 'unsupported' && 'font-normal')}>{identity.name}</div>
        {identity.email && <div className="font-normal">{identity.email}</div>}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {view.status !== 'unsupported' && (
        <>
          <UsageContent {...props} />
          <DropdownMenuSeparator />
          {href && (
            <DropdownMenuItem asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ReceiptTextIcon /> {t('全部记录')}
                <ArrowUpRightIcon className="ml-auto size-3.5 text-muted-foreground" />
              </a>
            </DropdownMenuItem>
          )}
        </>
      )}
      <DropdownMenuItem onSelect={logout}>
        <LogOutIcon /> {t('退出登录')}
      </DropdownMenuItem>
    </React.Fragment>
  )
}
