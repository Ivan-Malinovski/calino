import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocationSettingsStore } from '@/store/locationSettingsStore'
import styles from './Settings.module.css'

export function LocationSearchSettings() {
  const { t } = useTranslation('settings')
  const hasPlaces = useLocationSettingsStore((s) => s.places.length > 0)
  const clearPlaces = useLocationSettingsStore((s) => s.clearPlaces)
  const saved = useLocationSettingsStore((s) => !!s.keyEncrypted)
  const saveKey = useLocationSettingsStore((s) => s.saveKey)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(key: string) {
    setBusy(true)
    setFailed(false)
    try {
      await saveKey(key)
      setValue('')
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={styles.row} data-component="setting-row" data-setting="location-search">
      <div className={styles.rowInfo}>
        <div className={styles.rowLabel}>{t('general.locationSearch.label')}</div>
        <div className={styles.rowDesc}>
          {t('general.locationSearch.desc')}{' '}
          <a href="https://myprojects.geoapify.com/" target="_blank" rel="noreferrer">
            {t('general.locationSearch.getKey')}
          </a>
        </div>
        <div className={styles.rowDesc}>
          <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">
            Geoapify
          </a>{' '}
          · ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap
          </a>
        </div>
        {failed && <small role="alert">{t('general.locationSearch.failed')}</small>}
      </div>
      <div className={styles.rowControl} style={{ flexWrap: 'wrap' }}>
        <input
          type="password"
          autoComplete="off"
          className={styles.textInput}
          aria-label={t('general.locationSearch.key')}
          placeholder={saved ? t('general.locationSearch.saved') : t('general.locationSearch.key')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          type="button"
          className={styles.rowBtn}
          disabled={!value.trim() || busy}
          onClick={() => void save(value)}
        >
          {t('general.locationSearch.save')}
        </button>
        {hasPlaces && (
          <button type="button" className={styles.rowBtn} onClick={clearPlaces}>
            {t('general.locationSearch.clearPlaces')}
          </button>
        )}
        {saved && (
          <button
            type="button"
            className={styles.rowBtn}
            disabled={busy}
            onClick={() => void save('')}
          >
            {t('general.locationSearch.disable')}
          </button>
        )}
      </div>
    </div>
  )
}
