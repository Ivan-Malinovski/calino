import { useContext, useState } from 'react'
import { CalDAVContext } from '@/features/caldav/hooks/calDAVContext'
import styles from '@/features/settings/components/Settings.module.css'
import { deferEdit } from '@/lib/tabSession'
import { stopDesktopPush, usePushControl } from './control'
import { eligible, type Target } from './dav'
import { validOrigin } from './protocol'

const labels = {
  off: 'Off',
  connecting: 'Checking support and registering…',
  listening: 'Listening for changes',
  retrying: 'Connection lost. Retrying…',
  failed: 'Push unavailable. Turn off to clean up and check server support.',
  stopping: 'Removing registration…',
  cleanupFailed: 'Off. Removal was not confirmed. The server controls expiry.',
}

export function PushSettings() {
  const caldav = useContext(CalDAVContext)
  const { start, selection, status } = usePushControl()
  const [input, setInput] = useState('')
  const [chosen, setChosen] = useState('')
  if (!start || !caldav) return null
  const choices = caldav.accounts.flatMap((account) =>
    eligible(account, caldav.calendars).map((calendar) => {
      const target: Target = {
        accountId: account.id,
        credentialId: account.credentialId,
        username: account.username,
        serverUrl: account.serverUrl,
        collection: calendar.url,
      }
      return { target, label: account.name + ' / ' + calendar.name, id: calendar.id }
    })
  )
  const origin = selection?.origin ?? input
  const selected = choices.find(({ target, id }) =>
    selection
      ? target.accountId === selection.target.accountId &&
        target.collection === selection.target.collection
      : id === chosen
  )
  const ready = selected && validOrigin(origin, selected.target.serverUrl)
  return (
    <section className={styles.group} data-component="desktop-push">
      <h3 className={styles.groupLabel}>WebDAV Push (experimental)</h3>
      <p className={styles.rowDesc}>
        This session only. A change to one calendar refreshes its account. Your DAV server receives
        a random ntfy address. The provider can see delivery times. Use a separate, trusted HTTPS
        origin without a path or credentials. Scheduled refresh stays unchanged.
      </p>
      <label className={styles.row}>
        ntfy origin
        <input
          className={styles.textInput}
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://notify.example"
          value={origin}
          disabled={!!selection}
          onChange={(event) => setInput(event.target.value)}
        />
      </label>
      <label className={styles.row}>
        Calendar
        <select
          className={styles.select}
          value={selected?.id ?? ''}
          disabled={!!selection}
          onChange={(event) => setChosen(event.target.value)}
        >
          <option value="">Choose one calendar</option>
          {choices.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {!choices.length && (
        <p className={styles.rowDesc}>Requires a direct HTTPS CalDAV calendar.</p>
      )}
      <label className={styles.row}>
        Enable push for this session
        <input
          type="checkbox"
          checked={!!selection}
          disabled={status === 'stopping' || (!selection && !ready)}
          onChange={() => {
            if (selection) return void stopDesktopPush()
            if (!selected || !ready) return
            const enable = () => start({ target: selected.target, origin })
            if (!deferEdit(enable)) enable()
          }}
        />
      </label>
      <p className={styles.rowDesc} role="status">
        {labels[status]}
      </p>
      <p className={styles.rowDesc}>
        Turn off before changing the calendar or provider. Calino requests one hour and renews while
        running. After exit or failed removal, registration may last until server expiry.
      </p>
    </section>
  )
}
