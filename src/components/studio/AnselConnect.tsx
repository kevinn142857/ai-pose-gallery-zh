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

  return (
    <Button variant="outline" size="sm" disabled={anselBusy} onClick={connect}>
      {t('用 {name} 登录', { name: settings.name })}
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
  return (
    <div className="ansel-account ml-auto flex max-w-full">
      {identity ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="gap-1.5 px-1.5" title={identity.name}>
              <Avatar size="sm" aria-hidden="true">
                <AvatarFallback className="bg-primary text-primary-foreground">
                  {Array.from(identity.name)[0]}
                </AvatarFallback>
              </Avatar>
              <span className="max-w-[min(8rem,22cqw)] truncate">{identity.name}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8} className="w-60 max-w-[calc(100vw-1rem)]">
            {identity.email && (
              <>
                <DropdownMenuLabel className="font-normal text-muted-foreground [overflow-wrap:anywhere]">
                  {identity.email}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={() => updateApiConfig(disconnectAnsel)}>
              <LogOutIcon /> {t('退出登录')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : <LoginButton />}
    </div>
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
