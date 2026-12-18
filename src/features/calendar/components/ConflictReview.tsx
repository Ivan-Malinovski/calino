import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '@/components/common/Modal'
import { Button } from '@/components/common/Button'
import type { CalendarEvent } from '@/types'
import type { PendingChange } from '@/features/caldav/types'
import { getAllCalendars } from '@/features/caldav/sync/accountStorage'
import {
  inspectConflict,
  resolveConflict,
  type ConflictPreview,
} from '@/features/caldav/sync/conflictRecovery'
import styles from './SyncStatusIndicator.module.css'

function Summary({ event }: { event: CalendarEvent }) {
  return (
    <div className={styles.summary}>
      <strong>{event.title || event.id}</strong>
      <span>
        {[event.start, event.end]
          .filter(Boolean)
          .map((s) => s.replace('T', ' '))
          .join(' – ')}{' '}
        {event.timezone}
      </span>
      {event.location && <span>{event.location}</span>}
      {event.description && <span>{event.description}</span>}
    </div>
  )
}

function ConflictRow({
  change,
  onReplay,
}: {
  change: PendingChange
  onReplay: () => Promise<unknown>
}) {
  const { t } = useTranslation('calendar', { keyPrefix: 'ui.sync' })
  const [preview, setPreview] = useState<ConflictPreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const calendar = getAllCalendars().find((c) => c.id === change.calendarId)
  let local: CalendarEvent | undefined
  try {
    local = JSON.parse(change.data ?? 'null')
  } catch {
    /* Leave unreadable writes in the queue. */
  }
  const run = async (choice?: 'server' | 'local') => {
    setBusy(true)
    setError(false)
    try {
      if (!choice || !preview) setPreview(await inspectConflict(change))
      else {
        await resolveConflict(change, preview, choice)
        if (choice === 'local') await onReplay()
      }
    } catch {
      setPreview(undefined)
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={styles.row} aria-busy={busy}>
      <h3>
        {calendar?.name} · {change.type === 'delete' ? t('deletion') : t('local')}
      </h3>
      {local ? <Summary event={local} /> : change.eventId}
      {error && <p role="alert">{t('failed')}</p>}
      {preview ? (
        <>
          <h3>{t('remote')}</h3>
          {preview.events.length ? (
            preview.events.map((event) => <Summary key={event.id} event={event} />)
          ) : (
            <p>{t('gone')}</p>
          )}
          <div className={styles.actions}>
            <Button size="sm" disabled={busy} onClick={() => run('server')}>
              {t('keepServer')}
            </Button>
            {preview.canWrite && (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => run('local')}>
                {change.type === 'delete' ? t('deleteServer') : t('keepLocal')}
              </Button>
            )}
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => run()}>
            {busy ? t('loading') : t('compare')}
          </Button>
        </div>
      )}
    </section>
  )
}

export function ConflictReview({
  changes,
  onClose,
  onReplay,
}: {
  changes: PendingChange[]
  onClose: () => void
  onReplay: () => Promise<unknown>
}) {
  const { t } = useTranslation('calendar')
  return (
    <Modal isOpen onClose={onClose} title={t('ui.sync.conflicts')}>
      {changes.map((change) => (
        <ConflictRow key={change.id} change={change} onReplay={onReplay} />
      ))}
    </Modal>
  )
}
