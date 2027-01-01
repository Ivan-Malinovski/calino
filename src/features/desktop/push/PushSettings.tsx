import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalDAVContext } from '@/features/caldav/hooks/calDAVContext'
import styles from '@/features/settings/components/Settings.module.css'
import { deferEdit } from '@/lib/tabSession'
import { configurePush, usePushControl } from './control'
import { eligible } from './dav'
import { validOrigin } from './protocol'
import type { SessionStatus } from './session'
import { loadConfig, type PushConfig } from './store'
import { MAX_ACCOUNTS, MAX_COLLECTIONS } from './subscription'

export function PushSettings() {
  const { t, i18n } = useTranslation('settings')
  const caldav = useContext(CalDAVContext)
  const { supported, handlers, config, accounts, unresolved, storageFailed } = usePushControl()
  const [input, setInput] = useState<string>()
  const [saved, setSaved] = useState<PushConfig>()
  const [busy, setBusy] = useState(false)
  // A tab that is not editing has no manager. Show what is stored.
  useEffect(() => {
    if (!supported || handlers) return
    let mounted = true
    loadConfig().then(
      (value) => mounted && setSaved(value),
      () => usePushControl.setState({ storageFailed: true })
    )
    return () => {
      mounted = false
    }
  }, [supported, handlers])
  if (!supported || !caldav) return null

  const current = config ?? saved ?? { origin: '', accounts: [] }
  const origin = (input ?? current.origin).trim()
  const malformed = !!origin && !validOrigin(origin)
  const choices = caldav.accounts
    .map((account) => ({ account, total: eligible(account, caldav.calendars).length }))
    .filter(({ account, total }) => total || current.accounts.includes(account.id))

  function toggle(id: string, on: boolean) {
    const save = () => {
      setBusy(true)
      configurePush((previous) => {
        const rest = previous.accounts.filter((other) => other !== id)
        return on
          ? {
              // Another account may already use the saved address.
              origin: rest.length ? previous.origin : origin.replace(/\/$/, ''),
              accounts: [...rest, id],
            }
          : { ...previous, accounts: rest }
      })
        .then(() => setInput(undefined))
        .catch(() => usePushControl.setState({ storageFailed: true }))
        .finally(() => setBusy(false))
    }
    if (!deferEdit(save)) save()
  }

  const describe = (status: SessionStatus) =>
    [
      t(`push.state.${status.state}`, { live: status.live, total: status.total }),
      status.issue && t(`push.issue.${status.issue}`),
    ]
      .filter(Boolean)
      .join(' ')

  return (
    <section className={styles.group} data-component="push-settings">
      <h3 className={styles.groupLabel}>{t('push.title')}</h3>
      <p className={styles.accountHint}>{t('push.desc')}</p>
      <p className={styles.accountHint}>{t('push.privacy')}</p>
      <div className={styles.row} data-component="setting-row">
        <div className={styles.rowInfo}>
          <div className={styles.rowLabel}>{t('push.origin')}</div>
          <div className={styles.rowDesc} id="push-origin-hint">
            {t(current.accounts.length ? 'push.originLocked' : 'push.originHint')}
          </div>
        </div>
        <input
          className={styles.textInput}
          aria-label={t('push.origin')}
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://ntfy.example.com"
          aria-describedby="push-origin-hint"
          aria-invalid={malformed}
          value={input ?? current.origin}
          disabled={busy || current.accounts.length > 0}
          onChange={(event) => setInput(event.target.value)}
        />
      </div>
      {!choices.length && <p className={styles.accountHint}>{t('push.noAccounts')}</p>}
      {choices.map(({ account, total }) => {
        const on = current.accounts.includes(account.id)
        const status = on ? accounts[account.id] : undefined
        const allowed = validOrigin(origin, account.serverUrl, account.proxyUrl)
        const full = current.accounts.length >= MAX_ACCOUNTS
        return (
          <div
            className={styles.row}
            data-component="setting-row"
            data-push-state={status?.state ?? (on ? 'waiting' : 'off')}
            key={account.id}
          >
            <div className={styles.rowInfo}>
              <div className={styles.rowLabel}>{account.name}</div>
              <div className={styles.rowDesc} id={`push-${account.id}`} role="status">
                {status && describe(status)}
                {!on && full && t('push.accountLimit', { max: MAX_ACCOUNTS })}
                {!on && !full && origin && !malformed && !allowed && t('push.sameOrigin')}
                {total > MAX_COLLECTIONS && ' ' + t('push.calendarLimit', { max: MAX_COLLECTIONS })}
              </div>
            </div>
            <div className={styles.rowControl}>
              <label className={styles.toggle} data-component="toggle">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={busy || (!on && (!allowed || full))}
                  aria-label={t('push.enable', { account: account.name })}
                  aria-describedby={`push-${account.id}`}
                  onChange={() => toggle(account.id, !on)}
                />
                <span className={styles.pill} />
                <span className={styles.knob} />
              </label>
            </div>
          </div>
        )
      })}
      {malformed && (
        <p role="alert" className={styles.accountHint}>
          {t('push.originInvalid')}
        </p>
      )}
      {storageFailed && (
        <p role="alert" className={styles.accountHint}>
          {t('push.issue.storage')}
        </p>
      )}
      {unresolved.length > 0 && (
        <div className={styles.row} data-component="push-cleanup">
          <div className={styles.rowInfo}>
            {unresolved.map(({ accountId, count, until }) => (
              <div className={styles.rowDesc} key={accountId}>
                {t('push.cleanup', {
                  account:
                    caldav.accounts.find(({ id }) => id === accountId)?.name ??
                    t('push.removedAccount'),
                  number: count,
                  date: new Date(until).toLocaleString(i18n.language),
                })}
              </div>
            ))}
          </div>
          <div className={styles.rowControl}>
            <button
              type="button"
              className={styles.rowBtn}
              disabled={busy || !handlers}
              onClick={() => {
                setBusy(true)
                void handlers
                  ?.retry()
                  .catch(() => {})
                  .finally(() => setBusy(false))
              }}
            >
              {t('push.retry')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
