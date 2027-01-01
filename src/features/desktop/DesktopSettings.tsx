import { PushSettings } from './push/PushSettings'
import { useSettingsStore } from '@/store/settingsStore'
import { deferEdit } from '@/lib/tabSession'
import { normalizeRefresh, refreshMinutes } from './refresh'
import { useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import styles from '@/features/settings/components/Settings.module.css'
import { isOpenPage } from './openPage'
import { invoke } from './tauri'
import { applyEffects, useWindowEffects, type Material } from './windowEffects'

type Mode = 'off' | 'tray' | 'window' | 'blocked' | 'stale'

function Startup(): JSX.Element | null {
  const { t } = useTranslation('settings')
  const [mode, setMode] = useState<Mode>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const saving = useRef(false)

  useEffect(() => {
    let disposed = false
    const read = async () => {
      if (saving.current) return
      const current = ++request.current
      try {
        const value = await invoke?.('startup_mode', {})
        if (!disposed && current === request.current && value) {
          setMode(value as Mode)
          setError(false)
        }
      } catch {
        if (!disposed && current === request.current) setError(true)
      }
    }
    void read()
    window.addEventListener('focus', read)
    return () => {
      disposed = true
      window.removeEventListener('focus', read)
    }
  }, [])

  async function change(next: Mode): Promise<void> {
    request.current++
    saving.current = true
    setBusy(true)
    try {
      setMode((await invoke?.('set_startup_mode', { mode: next })) as Mode)
      setError(false)
    } catch {
      setError(true)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  if (!mode && !error) return null
  const enabled = mode === 'tray' || mode === 'window'
  const toggle = (id: 'login' | 'tray', checked: boolean, next: Mode) => (
    <div className={styles.row} data-component="setting-row" data-setting={id}>
      <div className={styles.rowInfo}>
        <div className={styles.rowLabel}>{t(`desktop.${id}`)}</div>
        <div className={styles.rowDesc} id={`desktop-${id}-hint`}>
          {t(`desktop.${id}Hint`)}
        </div>
      </div>
      <div className={styles.rowControl}>
        <label className={styles.toggle} data-component="toggle" data-setting={id}>
          <input
            type="checkbox"
            checked={checked}
            disabled={!mode || busy}
            aria-label={t(`desktop.${id}`)}
            aria-describedby={`desktop-${id}-hint`}
            onChange={() => void change(next)}
          />
          <span className={styles.pill} />
          <span className={styles.knob} />
        </label>
      </div>
    </div>
  )
  return (
    <section className={styles.group} data-component="desktop-startup">
      <h3 className={styles.groupLabel}>{t('desktop.startup')}</h3>
      {toggle(
        'login',
        enabled || mode === 'blocked',
        enabled || mode === 'blocked' ? 'off' : 'tray'
      )}
      {enabled && toggle('tray', mode === 'tray', mode === 'tray' ? 'window' : 'tray')}
      {(error || mode === 'blocked' || mode === 'stale') && (
        <p role="alert" className={styles.rowDesc}>
          {error
            ? t('desktop.failed')
            : mode === 'blocked'
              ? t('desktop.blocked')
              : t('desktop.stale')}
        </p>
      )}
    </section>
  )
}

function Effects(): JSX.Element | null {
  const { t } = useTranslation('settings')
  const { choices, support, busy, error } = useWindowEffects()
  if (!error && (!support || support === 'unsupported')) return null
  return (
    <section className={styles.group} data-component="desktop-effects">
      <h3 className={styles.groupLabel}>{t('desktop.effects')}</h3>
      {support === 'disabled' ? (
        <p className={styles.rowDesc}>{t('desktop.disabled')}</p>
      ) : (
        (['main', 'mini'] as const).map((name) => {
          const value = choices[name]
          const label = t(`desktop.${name}`)
          return (
            <div className={styles.row} data-component="setting-row" key={name}>
              <div className={styles.rowInfo}>
                <div className={styles.rowLabel}>{label}</div>
                <div className={styles.rowDesc} id={`desktop-${name}-hint`}>
                  {t(`desktop.${name}Hint`)}
                </div>
              </div>
              <div className={styles.rowControl}>
                <select
                  className={styles.select}
                  aria-label={label}
                  aria-describedby={`desktop-${name}-hint`}
                  disabled={busy || !support}
                  value={value === 'mica' && support !== 'windows' ? 'solid' : value}
                  onChange={(e) => applyEffects({ ...choices, [name]: e.target.value as Material })}
                >
                  <option value="solid">{t('desktop.solid')}</option>
                  {support === 'windows' && <option value="mica">{t('desktop.mica')}</option>}
                  <option value="blur">{t('desktop.blur')}</option>
                </select>
              </div>
            </div>
          )
        })
      )}
      {error && (
        <p role="alert" className={styles.rowDesc}>
          {t('desktop.failed')}
        </p>
      )}
    </section>
  )
}

function BackgroundRefresh(): JSX.Element {
  const { t } = useTranslation('settings')
  const minutes = useSettingsStore((s) => s.desktopRefreshMinutes)
  return (
    <section className={styles.group}>
      <h3 className={styles.groupLabel}>{t('desktop.refresh')}</h3>
      <div className={styles.row} data-component="setting-row">
        <div className={styles.rowInfo}>
          <div className={styles.rowLabel}>{t('desktop.interval')}</div>
          {!invoke && <div className={styles.rowDesc}>{t('desktop.tabHint')}</div>}
        </div>
        <select
          className={styles.select}
          aria-label={t('desktop.interval')}
          value={minutes}
          onChange={(event) => {
            const value = normalizeRefresh(Number(event.target.value))
            const save = () =>
              useSettingsStore.getState().updateSettings({ desktopRefreshMinutes: value })
            if (!deferEdit(save)) save()
          }}
        >
          {refreshMinutes.map((value) => (
            <option key={value} value={value}>
              {value || t('desktop.off')}
            </option>
          ))}
        </select>
      </div>
    </section>
  )
}

export function DesktopSettings(): JSX.Element | null {
  if (!isOpenPage()) return null
  return (
    <>
      {invoke && <Startup />}
      <BackgroundRefresh />
      <PushSettings />
      {invoke && <Effects />}
    </>
  )
}
