import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { anselSettings, beginAnselConnect, disconnectAnsel, finishAnselConnect } from '@/services/anselConnect'
import { useStudio } from '@/store/studioStore'

const settings = anselSettings({
  VITE_ANSEL_LOGIN_URL: import.meta.env.VITE_ANSEL_LOGIN_URL,
  VITE_ANSEL_API_URL: import.meta.env.VITE_ANSEL_API_URL,
  VITE_ANSEL_NAME: import.meta.env.VITE_ANSEL_NAME,
})

export function AnselConnect() {
  const { apiConfig, updateApiConfig } = useStudio()
  const [busy, setBusy] = useState(false)
  const checked = useRef(false)

  useEffect(() => {
    if (checked.current || !window.location.search) return
    checked.current = true
    setBusy(true)
    void finishAnselConnect(settings, window, updateApiConfig).then((result) => {
      setBusy(false)
      if (result === 'denied') toast.error(t('已拒绝授权'))
      if (result === 'invalid_state') toast.error(t('授权状态不匹配，请重新连接'))
      if (result === 'failed') toast.error(t('换取密钥失败，请重新连接'))
    })
  }, [updateApiConfig])

  if (!settings || apiConfig.activeProvider !== 'gpt') return null
  const { name } = settings

  async function connect() {
    if (!settings || busy) return
    setBusy(true)
    try {
      await beginAnselConnect(settings, window)
    } catch {
      toast.error(t('无法发起授权'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="col-span-full flex items-center gap-2">
      {apiConfig.providers.gpt.anselConnected ? (
        <>
          <span className="text-sm font-medium">{t('已连接 {name}', { name })}</span>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => updateApiConfig(disconnectAnsel)}>
            {t('断开')}
          </Button>
        </>
      ) : (
        <Button size="sm" disabled={busy} onClick={connect}>
          {t('用 {name} 连接', { name })}
        </Button>
      )}
    </div>
  )
}
