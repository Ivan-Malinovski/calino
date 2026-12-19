import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '@/components/common/Modal'
import { Button } from '@/components/common/Button'
import { useSettingsStore } from '@/store/settingsStore'
import { clockPattern, formatDisplayDate, formatInZone, toEventInstant } from '@/lib/datetime'
import type { CalendarEvent } from '@/types'
import type { PendingChange } from '@/features/caldav/types'
import { getAllCalendars } from '@/features/caldav/sync/accountStorage'
import {
  inspectConflict,
  resolveConflict,
  type ConflictPreview,
} from '@/features/caldav/sync/conflictRecovery'
import styles from './SyncStatusIndicator.module.css'

function Summary({ event, other }: { event: CalendarEvent; other?: CalendarEvent }) {
  const { t } = useTranslation('calendar')
  const timeFormat = useSettingsStore((state) => state.timeFormat)
  const displayDate = (value: string, item: CalendarEvent) => {
    if (!value) return ''
    try {
      if (item.isAllDay || value.length === 10)
        return `${formatDisplayDate(value.slice(0, 10), 'PP')} · ${t('modals.eventForm.allDay')}`
      const pattern = `PP · ${clockPattern(timeFormat)}`
      return item.timezone
        ? formatInZone(toEventInstant(value, item.timezone), item.timezone, pattern)
        : formatDisplayDate(value, pattern)
    } catch {
      return value
    }
  }
  const fields = [
    ['title', '', (item: CalendarEvent) => item.title || item.id],
    ['start', t('modals.eventForm.start'), (item: CalendarEvent) => displayDate(item.start, item)],
    ['end', t('modals.eventForm.end'), (item: CalendarEvent) => displayDate(item.end, item)],
    ['zone', t('modals.eventForm.timezone'), (item: CalendarEvent) => item.timezone],
    ['location', t('modals.eventModal.location'), (item: CalendarEvent) => item.location],
    ['description', t('modals.eventModal.description'), (item: CalendarEvent) => item.description],
  ] as const
  return (
    <div className={styles.summary}>
      {fields.map(([key, label, read]) => {
        const value = read(event) || ''
        const changed = other && value !== (read(other) || '')
        if (!value && !changed) return null
        return (
          <div key={key} data-field={key} className={changed ? styles.changed : undefined}>
            {label && <span className={styles.fieldLabel}>{label}: </span>}
            {key === 'title' ? <strong>{value}</strong> : value || '—'}
            {changed && <small>{t('ui.sync.different')}</small>}
          </div>
        )
      })}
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
  const counterpart = preview?.events.find((event) => event.id === change.eventId)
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
      {local ? <Summary event={local} other={counterpart} /> : change.eventId}
      {error && <p role="alert">{t('failed')}</p>}
      {preview ? (
        <>
          <h3>{t('remote')}</h3>
          {preview.events.length ? (
            preview.events.map((event) => (
              <Summary
                key={event.id}
                event={event}
                other={event === counterpart ? local : undefined}
              />
            ))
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
