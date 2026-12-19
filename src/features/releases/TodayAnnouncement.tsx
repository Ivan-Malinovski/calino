import { lazy, Suspense, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { X } from 'lucide-react'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { useSettingsStore } from '@/store/settingsStore'
import { finishDiscovery, useNewToday } from './discovery'
import styles from './Releases.module.css'

// Keep the full set of landscapes out of the initial calendar bundle.
const Landscape = lazy(() =>
  import('../calendar/components/TodayLandscape').then((m) => ({ default: m.TodayLandscape }))
)

export function Postcard(): JSX.Element {
  return (
    <div className={styles.art} aria-hidden="true">
      <ErrorBoundary fallback={<span />}>
        <Suspense fallback={null}>
          <Landscape day="2027-04-18" phase="dawn" alternate={0} southern={false} />
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}

export function TodayBadge(): JSX.Element | null {
  const { t } = useTranslation('settings')
  return useNewToday() ? (
    <span className={styles.badge} data-component="today-new">
      {t('about.new')}
    </span>
  ) : null
}

export function TodayAnnouncement(): JSX.Element | null {
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const enabled = useSettingsStore((s) => s.todayEnabled)
  const update = useSettingsStore((s) => s.updateSettings)
  const isNew = useNewToday()
  if (!isNew || !enabled || pathname === '/today') return null

  return (
    <aside
      className={styles.announcement}
      aria-label={t('about.meet')}
      data-component="today-announcement"
    >
      <Postcard />
      <div className={styles.copy}>
        <strong>{t('about.meet')}</strong>
        <p>{t('about.intro')}</p>
        <div className={styles.actions}>
          <button className={styles.primary} onClick={() => navigate('/today')}>
            {t('about.try')}
          </button>
          <button
            title={t('about.hide')}
            onClick={() => {
              finishDiscovery('today', 'dismissed')
              update({ todayEnabled: false, todayStartup: false })
            }}
          >
            {t('about.decline')}
          </button>
        </div>
      </div>
      <button
        className={styles.close}
        aria-label={t('common:actions.close')}
        onClick={() => finishDiscovery('today', 'dismissed')}
      >
        <X size={15} />
      </button>
    </aside>
  )
}
