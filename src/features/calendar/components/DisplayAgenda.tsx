import { useEffect, useEffectEvent, useState, type JSX } from 'react'
import { requestDisplaySync } from '@/lib/tabSession'
import { useTabWriter } from '@/hooks/useTabWriter'
import { useTranslation } from 'react-i18next'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { useWebcalSubscriptions } from '@/features/webcal/hooks/useWebcalSubscriptions'
import { addDays, formatDayMonth, formatWeekdayLong } from '@/lib/datetime'
import { formatHomeClock, homeDayKey, homeMidnight } from '@/lib/homeTimezone'
import { useCalendarStore } from '@/store/calendarStore'
import { useConfigStore } from '@/store/configStore'
import { useProgressStore } from '@/store/progressStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useAppointments } from '../hooks/useAppointments'
import { useNow } from '../hooks/useNow'
import { appointmentsInDay, MINUTE } from '../lib/availability'
import styles from './DisplayAgenda.module.css'

// The sidebar normally starts the first sync and owns the feed refresh timer.
// A wall display can remain open for days without any manual refresh.
function useDisplaySync() {
  const { accounts, syncAll, syncState, provisioningFailed, retryProvisioning } = useCalDAV()
  const writer = useTabWriter()
  const feeds = useWebcalSubscriptions()
  const [failed, setFailed] = useState(false)
  const loading = useProgressStore((s) => s.tasks.length > 0)
  const refresh = useEffectEvent(async (retry: boolean) => {
    if (document.hidden) return
    if (!writer) return requestDisplaySync()
    if (retry) void feeds.retryProvisioning()
    // Connecting a new account already imports its events.
    if (syncState.status === 'syncing') return
    try {
      if (retry) await retryProvisioning()
      await syncAll()
      setFailed(false)
    } catch {
      setFailed(true)
    }
  })
  const connected = accounts.length > 0
  useEffect(() => {
    const initial =
      !writer || connected ? window.setTimeout(() => void refresh(false), 0) : undefined
    // Keep the timer even before a first successful connection.
    const sync = () => void refresh(true)
    const timer = setInterval(sync, 5 * MINUTE)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      window.clearTimeout(initial)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [connected, writer])

  return {
    failed:
      failed ||
      provisioningFailed ||
      feeds.provisioningFailed ||
      syncState.status === 'error' ||
      feeds.subscriptions.some((s) => s.lastError),
    syncing: loading || syncState.status === 'syncing',
  }
}

export default function DisplayAgenda(): JSX.Element {
  const { t } = useTranslation(['calendar', 'caldav', 'settings'])
  const configFailed = useConfigStore((s) => s.runtimeConfigFailed)
  const { failed, syncing } = useDisplaySync()
  const error = configFailed
    ? t('settings:hostedConfigSignIn.unavailable')
    : failed && t('caldav:ui.syncFailed')
  const now = useNow()
  const today = homeDayKey(now)
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index))
  const items = useAppointments(today, days[days.length - 1])
  const calendars = useCalendarStore((s) => s.calendars)
  const timeFormat = useSettingsStore((s) => s.timeFormat)
  const clock = (ms: number) => formatHomeClock(new Date(ms), timeFormat)

  return (
    <main key={today} id="main-content" data-component="display-agenda" className={styles.agenda}>
      {error && (
        <div role="status" className={styles.error}>
          {error}
        </div>
      )}
      {days.map((day) => {
        const events = appointmentsInDay(items, day)
        const remaining = events
          .filter(({ start, end }) => end > +now || start >= +now)
          .sort((a, b) => Number(b.event.isAllDay) - Number(a.event.isAllDay))
        if (day !== today && !remaining.length) return null
        const midnight = +homeMidnight(day)
        const tomorrow = +homeMidnight(addDays(day, 1))
        return (
          <section key={day}>
            <header>
              <h2>
                <time dateTime={day}>
                  {formatWeekdayLong(day)}, {formatDayMonth(day)}
                </time>
              </h2>
              {day === today && <time dateTime={now.toISOString()}>{clock(+now)}</time>}
            </header>
            {!remaining.length && !error && (
              <p>
                {syncing
                  ? t('caldav:progress.syncingEvents')
                  : t(events.length ? 'today.finished' : 'today.noEvents')}
              </p>
            )}
            <ul>
              {remaining.map(({ event, start, end }) => {
                const active = day === today && !event.isAllDay && start <= +now && +now < end
                const color = event.color || calendars.find((c) => c.id === event.calendarId)?.color
                return (
                  <li key={event.id}>
                    <span className={styles.time}>
                      {event.isAllDay ? (
                        t('modals.eventPreview.allDay')
                      ) : (
                        <>
                          {start < midnight ? '…' : clock(start)}
                          {end > start && <small>{end > tomorrow ? '…' : clock(end)}</small>}
                        </>
                      )}
                    </span>
                    <div className={styles.details} style={{ borderColor: color }}>
                      <strong>{event.title || t('modals.icsImport.untitled')}</strong>
                      {event.location && <small>{event.location}</small>}
                    </div>
                    {active && <span className={styles.now}>{t('today.now')}</span>}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </main>
  )
}
