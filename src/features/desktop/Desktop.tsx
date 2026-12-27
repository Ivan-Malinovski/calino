import { create } from 'zustand'
import { X } from 'lucide-react'
import settings from '@/features/settings/components/Settings.module.css'
import styles from './Desktop.module.css'
import { lazy, Suspense, useEffect, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { showToast } from '@/lib/toast'

const invoke = (
  window as Window & {
    __TAURI__?: {
      core?: { invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown> }
    }
  }
).__TAURI__?.core?.invoke
const MiniCalendar = lazy(() => import('./MiniCalendar'))
const actions = ['toggle', 'mini'] as const
type Action = (typeof actions)[number]
const saved = (action: Action): string => localStorage.getItem('calino-shortcut-' + action) ?? ''
type Backend = 'native' | 'x11' | 'portal' | 'portal1' | 'manual'
type Status = 'off' | 'pending' | 'on' | 'failed'
const portalKey = 'calino-portal-enabled'
const corners = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
type Corner = (typeof corners)[number]
const useDesktop = create<{ backend?: Backend; status: Status; failures: Action[] }>(() => ({
  status: 'off',
  failures: [],
}))
async function portal(labels: string[], enabled: boolean, configure: boolean): Promise<void> {
  const previous = useDesktop.getState().status
  useDesktop.setState({ status: 'pending' })
  try {
    await invoke?.('portal_shortcuts', { labels, enabled, configure })
    if (enabled) localStorage.setItem(portalKey, 'yes')
    else localStorage.removeItem(portalKey)
    useDesktop.setState({ status: enabled ? 'on' : 'off' })
  } catch {
    useDesktop.setState({ status: previous === 'on' ? 'on' : 'failed' })
  }
}
async function initialize(labels: string[]): Promise<void> {
  const backend = await invoke?.('shortcut_backend', {}).catch(() => undefined)
  if (backend === 'native' || backend === 'x11') {
    useDesktop.setState({ backend })
    for (const action of actions)
      if (saved(action))
        void bind(action, saved(action)).catch(() =>
          useDesktop.setState(({ failures }) => ({ failures: [...failures, action] }))
        )
  } else if (backend === 'portal' || backend === 'portal1') {
    useDesktop.setState({ backend })
    if (localStorage.getItem(portalKey) === 'yes') await portal(labels, true, false)
  } else if (backend === 'manual') useDesktop.setState({ backend })
}
let initialized = false
async function bind(action: Action, key: string): Promise<void> {
  await invoke?.('set_shortcut', { mini: action === 'mini', key })
  useDesktop.setState(({ failures }) => ({ failures: failures.filter((key) => key !== action) }))
}

export function DesktopShortcuts(): JSX.Element | null {
  const { t } = useTranslation('calendar')
  const [record, setRecord] = useState<Action>()
  const [error, setError] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const { backend, status, failures } = useDesktop()
  // Stays unset where the desktop places windows itself, and in older builds.
  const [corner, setCorner] = useState<Corner>()
  useEffect(() => {
    void invoke?.('mini_corner', {})
      .then((value) => setCorner(corners.find((name) => name === value)))
      .catch(() => {})
  }, [])
  if (!invoke || !backend) return null
  const labels = actions.map((action) => t(`collections.${action}`))
  const direct = backend === 'native' || backend === 'x11'
  const active = status === 'on'

  async function save(action: Action, key: string): Promise<void> {
    setBusy(true)
    try {
      await bind(action, key)
      localStorage.setItem('calino-shortcut-' + action, key)
      setError(undefined)
    } catch {
      setError(action)
    } finally {
      setBusy(false)
      setRecord(undefined)
    }
  }
  async function move(next: Corner): Promise<void> {
    try {
      await invoke?.('set_mini_corner', { corner: next })
      setCorner(next)
    } catch {
      showToast(t('collections.miniPositionFailed'))
    }
  }
  return (
    <section className={settings.group} data-component="desktop-shortcuts">
      <h3 className={settings.groupLabel}>{t('collections.shortcuts')}</h3>
      {(backend === 'portal' || backend === 'portal1') && (
        <div className={settings.row}>
          <div className={settings.rowInfo}>
            <div className={settings.rowLabel}>{t('collections.systemShortcuts')}</div>
            <div className={settings.rowDesc}>{t('collections.portalHint')}</div>
            {status === 'failed' && <span role="alert">{t('collections.conflict')}</span>}
          </div>
          <div className={`${settings.rowControl} ${styles.controls}`}>
            {(!active || backend === 'portal') && (
              <button
                className={styles.portal}
                type="button"
                disabled={status === 'pending'}
                onClick={() => void portal(labels, true, true)}
              >
                {t('collections.configure')}
              </button>
            )}
            {active && (
              <button
                className={styles.portal}
                type="button"
                onClick={() => void portal(labels, false, false)}
              >
                {t('collections.disable')}
              </button>
            )}
          </div>
        </div>
      )}
      {direct &&
        actions.map((action) => (
          <div key={action} className={settings.row} data-component="setting-row">
            <div className={settings.rowInfo}>
              <div className={settings.rowLabel}>{t(`collections.${action}`)}</div>
              <div className={settings.rowDesc}>{t(`collections.${action}Hint`)}</div>
              {(error === action || failures.includes(action)) && (
                <span role="alert">{t('collections.conflict')}</span>
              )}
            </div>
            <div className={`${settings.rowControl} ${styles.controls}`}>
              <button
                type="button"
                data-component={'shortcut-' + action}
                disabled={busy}
                aria-label={t(`collections.${action}`)}
                aria-pressed={record === action}
                className={styles.binding}
                onClick={() => setRecord(action)}
                onBlur={() => setRecord(undefined)}
                onKeyDown={(e) => {
                  if (record !== action || e.key === 'Tab') return
                  e.preventDefault()
                  e.stopPropagation()
                  if (e.key === 'Escape') {
                    setRecord(undefined)
                    return
                  }
                  if (
                    !(e.ctrlKey || e.altKey || e.metaKey) ||
                    !/^(Key[A-Z]|Digit[0-9]|F\d{1,2}|Space)$/.test(e.code)
                  )
                    return
                  void save(
                    action,
                    [
                      e.ctrlKey && 'Ctrl',
                      e.altKey && 'Alt',
                      e.metaKey && 'Super',
                      e.shiftKey && 'Shift',
                      e.code,
                    ]
                      .filter(Boolean)
                      .join('+')
                  )
                }}
              >
                {record === action
                  ? t('collections.record')
                  : saved(action)
                    ? saved(action)
                        .split('+')
                        .map((key) => <kbd key={key}>{key.replace(/^(Key|Digit)/, '')}</kbd>)
                    : t('collections.unset')}
              </button>
              {saved(action) && (
                <button
                  type="button"
                  className={styles.clear}
                  disabled={busy}
                  aria-label={`${t('collections.clear')}: ${t(`collections.${action}`)}`}
                  onClick={() => void save(action, '')}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        ))}
      {corner && (
        <div className={settings.row} data-component="setting-row">
          <div className={settings.rowInfo}>
            <div className={settings.rowLabel}>{t('collections.miniPosition')}</div>
            <div className={settings.rowDesc}>{t('collections.miniPositionHint')}</div>
          </div>
          <div className={settings.rowControl}>
            <select
              className={settings.select}
              value={corner}
              aria-label={t('collections.miniPosition')}
              onChange={(e) => void move(e.target.value as Corner)}
            >
              {corners.map((name) => (
                <option key={name} value={name}>
                  {t(`collections.corners.${name}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      {backend !== 'native' && (
        <div className={settings.row}>
          <div className={settings.rowInfo}>
            <div className={settings.rowLabel}>{t('collections.commands')}</div>
            <div className={settings.rowDesc}>{t('collections.commandHint')}</div>
            {actions.map((action) => (
              <div key={action} className={styles.command}>
                <code>Calino --{action}</code>
                {t(`collections.${action}`)}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

export function DesktopIntegration(): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation('calendar')
  useEffect(() => {
    if (!invoke) return
    if (!initialized) {
      initialized = true
      void initialize(actions.map((action) => t(`collections.${action}`)))
    }
    let stale = false
    const onMini = (e: Event): void => {
      stale = true
      setOpen((e as CustomEvent<boolean>).detail)
    }
    const closed = (): void => {
      useDesktop.setState({ status: 'failed' })
    }
    window.addEventListener('calino-mini', onMini)
    window.addEventListener('calino-portal-closed', closed)
    void invoke('mini_active', {})
      .then((value) => {
        if (!stale && typeof value === 'boolean') setOpen(value)
      })
      .catch(() => {})
    return () => {
      stale = true
      window.removeEventListener('calino-mini', onMini)
      window.removeEventListener('calino-portal-closed', closed)
    }
  }, [t])
  return open ? (
    <Suspense fallback={null}>
      <MiniCalendar />
    </Suspense>
  ) : null
}
