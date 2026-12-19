import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { ClockAlert } from 'lucide-react'
import { clockPattern, formatInZone, zonedDayKey } from '@/lib/datetime'
import { homeDayKey } from '@/lib/homeTimezone'
import { useSettingsStore } from '@/store/settingsStore'
import { useNow } from '../hooks/useNow'
import { useAppointments } from '../hooks/useAppointments'
import {
  busyIntervals,
  dayWindow,
  MINUTE,
  openings,
  suggest,
  type Interval,
} from '../lib/availability'
import styles from './OverlapHint.module.css'

interface Props extends Interval {
  zone: string
  travel?: number
  exclude?: string | null
  onPick: (start: string, end: string) => void
}

export function OverlapHint({
  start,
  end,
  zone,
  travel = 0,
  exclude,
  onPick,
}: Props): JSX.Element | null {
  const { t } = useTranslation('calendar')
  const hours = useSettingsStore((s) => s.schedulingHours)
  const timeFormat = useSettingsStore((s) => s.timeFormat)
  const now = +useNow()
  const departure = start - travel * MINUTE
  const day = homeDayKey(new Date(start))
  const items = useAppointments(homeDayKey(new Date(departure)), homeDayKey(new Date(end)))
  // The recurring editor seeds from the series anchor, not the clicked date.
  // Detached overrides have independent IDs and can genuinely conflict.
  const busy = busyIntervals(items).filter(
    ({ event }) => !exclude || (event.id !== exclude && event.occurrenceMasterId !== exclude)
  )
  const clashes = busy.filter((i) => i.start < end && i.end > departure)
  if (!clashes.length) return null
  const window = dayWindow(day, hours)
  if (start >= now)
    window.start = Math.max(window.start, Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE)
  const slots = suggest(openings(busy, window), { start, end }, travel).slice(0, 2)
  const wall = (ms: number) => formatInZone(new Date(ms), zone, "yyyy-MM-dd'T'HH:mm")
  const label = (ms: number) =>
    formatInZone(
      new Date(ms),
      zone,
      (zonedDayKey(new Date(ms), zone) === zonedDayKey(new Date(start), zone) ? '' : 'MMM d · ') +
        clockPattern(timeFormat)
    )
  return (
    <aside className={styles.hint} data-component="overlap-hint">
      <div role="status">
        <ClockAlert size={15} aria-hidden />{' '}
        {t('today.overlap', { titles: clashes.map((i) => i.event.title).join(', ') })}
      </div>
      {slots.length > 0 && (
        <div>
          {t('today.instead')}{' '}
          {slots.map((slot) => (
            <button
              key={slot.start}
              type="button"
              onClick={() => onPick(wall(slot.start), wall(slot.end))}
            >
              {label(slot.start)} – {label(slot.end)}
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}
