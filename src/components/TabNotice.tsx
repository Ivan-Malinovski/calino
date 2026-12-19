import { useEffect, useState, type JSX } from 'react'
import { PanelsTopLeft } from 'lucide-react'
import { TodayLandscape } from '@/features/calendar/components/TodayLandscape'
import { useTranslation } from 'react-i18next'
import { tabSignal } from '@/lib/tabSignal'
import styles from './TabNotice.module.css'

function Locate({ label, marked }: { label: string; marked: string }): JSX.Element | null {
  const [channel] = useState(tabSignal)
  const [found, setFound] = useState(false)
  useEffect(() => {
    if (!channel) return
    let timer: number | undefined
    const marked = ({ data }: MessageEvent) => {
      if (data !== 'marked') return
      setFound(true)
      clearTimeout(timer)
      timer = window.setTimeout(() => setFound(false), 20000)
    }
    channel.addEventListener('message', marked)
    return () => {
      channel.removeEventListener('message', marked)
      clearTimeout(timer)
      channel.close()
    }
  }, [channel])
  if (!channel) return null
  return (
    <>
      <button onClick={() => channel.postMessage('locate')}>
        <PanelsTopLeft size={17} aria-hidden="true" />
        {label}
      </button>
      <div role="status" className={styles.feedback}>
        {found && marked}
      </div>
    </>
  )
}

export function TabNotice({
  lang,
  title,
  failed,
  dark,
  sceneDay,
}: {
  lang: string
  title: string
  failed: boolean
  dark: boolean
  sceneDay: string
}): JSX.Element {
  const { t } = useTranslation('common')
  return (
    <main className={styles.screen} lang={lang} data-dark={dark} data-component="tab-notice">
      <section className={styles.panel} aria-labelledby="tab-title">
        <div className={styles.picture} aria-hidden="true">
          <TodayLandscape
            phase={dark ? 'night' : 'dawn'}
            day={sceneDay}
            alternate={0}
            southern={false}
          />
        </div>
        <div className={styles.body}>
          <h1 id="tab-title">{title}</h1>
          {failed ? (
            <>
              <p role="alert">{t('errors:toast.storage.error')}</p>
              <button onClick={() => location.reload()}>
                {t('common:ui.errorBoundary.retry')}
              </button>
            </>
          ) : (
            <>
              <p>{t('common:ui.tabHandoff')}</p>
              <Locate label={t('common:ui.locateTab')} marked={t('common:ui.tabMarked')} />
            </>
          )}
        </div>
      </section>
    </main>
  )
}
