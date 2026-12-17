import { useEffect, useRef } from 'react'
import { LogOutIcon } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { anselIdentity, anselSettings, beginAnselConnect, disconnectAnsel, finishAnselConnect } from '@/services/anselConnect'
import { useStudio } from '@/store/studioStore'

const settings = anselSettings({
  VITE_ANSEL_LOGIN_URL: import.meta.env.VITE_ANSEL_LOGIN_URL,
  VITE_ANSEL_API_URL: import.meta.env.VITE_ANSEL_API_URL,
  VITE_ANSEL_CLIENT_ID: import.meta.env.VITE_ANSEL_CLIENT_ID,
  VITE_ANSEL_NAME: import.meta.env.VITE_ANSEL_NAME,
})

function LoginButton() {
  const { anselBusy, setAnselBusy } = useStudio()
  if (!settings) return null

  async function connect() {
    if (!settings || anselBusy) return
    setAnselBusy(true)
    try {
      await beginAnselConnect(settings, window)
    } catch {
      toast.error(t('无法发起授权'))
    } finally {
      setAnselBusy(false)
    }
  }

  const label = t('用 {name} 登录', { name: settings.name })
  // 设置页没有 header 容器，始终保留完整文案。顶栏在 @3xl 还会展开随机按钮和语言列表。
  return (
    <Button
      variant="outline" size="sm" disabled={anselBusy} onClick={connect}
      aria-label={label} title={label}
      className="@max-sm/header:-ml-1 @max-sm/header:-mr-2 @max-4xl/header:px-1 @max-4xl/header:text-xs"
    >
      <span className="hidden @max-sm/header:inline">{settings.name}</span>
      <span className="hidden @sm/header:@max-4xl/header:inline">{t('{name} 登录', { name: settings.name })}</span>
      <span className="@max-4xl/header:hidden">{label}</span>
    </Button>
  )
}

export function AnselAccount() {
  const { apiConfig, updateApiConfig, setAnselBusy } = useStudio()
  const checked = useRef(false)

  // 只有全站挂载一次的顶栏处理回调，两个登录按钮共用忙碌状态。
  useEffect(() => {
    if (checked.current || window.location.pathname !== '/settings' || !window.location.search) return
    checked.current = true
    setAnselBusy(true)
    void finishAnselConnect(settings, window, updateApiConfig).then((result) => {
      setAnselBusy(false)
      if (result === 'denied') toast.error(t('已拒绝授权'))
      if (result === 'invalid_state') toast.error(t('授权状态不匹配，请重新登录'))
      if (result === 'failed') toast.error(t('登录失败，请重试'))
    })
  }, [updateApiConfig, setAnselBusy])

  if (!settings) return null
  const identity = anselIdentity(apiConfig.providers.gpt)
  if (!identity) return <LoginButton />

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="icon-sm" aria-label={identity.name} title={identity.name}
          className="@4xl/header:w-auto @4xl/header:gap-1.5 @4xl/header:px-1.5"
        >
          <Avatar size="sm" aria-hidden="true">
            <AvatarFallback className="bg-primary text-primary-foreground">
              {Array.from(identity.name)[0]}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate @4xl/header:inline">{identity.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-60 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel className="[overflow-wrap:anywhere]">
          <div className="text-sm text-foreground">{identity.name}</div>
          {identity.email && <div className="font-normal">{identity.email}</div>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => updateApiConfig(disconnectAnsel)}>
          <LogOutIcon /> {t('退出登录')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AnselConnect() {
  const { apiConfig } = useStudio()
  if (!settings || apiConfig.activeProvider !== 'gpt') return null
  return (
    <div className="col-span-full flex items-center text-sm font-medium">
      {anselIdentity(apiConfig.providers.gpt)
        ? t('已用 {name} 账号连接', { name: settings.name })
        : <LoginButton />}
    </div>
  )
}
