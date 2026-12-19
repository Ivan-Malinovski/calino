import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { config } from '@/config'
import { Postcard } from '@/features/releases/TodayAnnouncement'
import { useSettingsStore } from '@/store/settingsStore'
import { SettingsPageHeading } from './SettingsPageHeading'
import styles from './Settings.module.css'
import release from '@/features/releases/Releases.module.css'

const history = [
  { version: '0.44.0', text: 'about.desktop' },
  { version: '0.43.0', text: 'about.zones' },
]

export function WhatsNew({
  searchControl,
  configure,
}: {
  searchControl?: JSX.Element
  configure: (key: string) => void
}): JSX.Element {
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const enabled = useSettingsStore((s) => s.todayEnabled)
  const update = useSettingsStore((s) => s.updateSettings)
  return (
    <section className={`${styles.section} ${styles.sectionActive}`} data-component="whats-new">
      <SettingsPageHeading title={t('about.title')} searchControl={searchControl} />
      <div className={styles.group}>
        <Postcard />
        <div className={styles.groupLabel}>Calino · {config.appVersion}</div>
        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <div className={styles.rowLabel}>{t('about.meet')}</div>
            <div className={styles.rowDesc}>
              {t('about.intro')} {t('about.start')}
            </div>
          </div>
          <div className={release.actions}>
            <button
              className={release.primary}
              onClick={() => {
                if (!enabled) update({ todayEnabled: true, todayStartup: false })
                navigate('/today')
              }}
            >
              {t(enabled ? 'about.try' : 'about.enable')}
            </button>
          </div>
        </div>
        {(['schedulingHours', 'overlapSuggestions'] as const).map((key) => (
          <div key={key} className={styles.row}>
            <div className={styles.rowInfo}>
              <div className={styles.rowLabel}>{t(`calendar.${key}.label`)}</div>
              <div className={styles.rowDesc}>{t(`calendar.${key}.desc`)}</div>
            </div>
            <div className={release.actions}>
              <button onClick={() => configure(t(`calendar.${key}.label`))}>
                {t('about.configure')}
              </button>
            </div>
          </div>
        ))}
        <div className={styles.row}>
          <div className={styles.rowInfo}>
            <div className={styles.rowLabel}>{t('about.conflicts')}</div>
            <div className={styles.rowDesc}>{t('about.review')}</div>
          </div>
        </div>
      </div>
      <div className={styles.group}>
        <div className={styles.groupLabel}>{t('about.previous')}</div>
        {history.map(({ version, text }) => (
          <details className={release.history} key={version}>
            <summary>Calino {version}</summary>
            <p>{t(text)}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
