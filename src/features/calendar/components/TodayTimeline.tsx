import { useEffect, useState, type RefObject, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpDown, ChevronRight, CirclePlus, MapPin, Timer } from 'lucide-react'
import { formatHomeClock, homeDayKey, homeMidnight } from '@/lib/homeTimezone'
import { addDays } from '@/lib/datetime'
import { formatTravelDuration } from '@/lib/events'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalendarStore } from '@/store/calendarStore'
import { MINUTE, type Appointment, type Interval } from '../lib/availability'
import styles from './TodayView.module.css'

export function EventRow({
  item,
  day,
  now,
  next,
  compact = false,
  overlap = false,
}: {
  item: Appointment
  day: string
  now: number
  next?: boolean
  compact?: boolean
  overlap?: boolean
}): JSX.Element {
  const { t } = useTranslation('calendar')
  const { event, start, end } = item
  const format = useSettingsStore((s) => s.timeFormat)
  const clock = (ms: number) => formatHomeClock(new Date(ms), format)
  const color = useCalendarStore(
    (s) =>
      event.color || s.calendars.find((c) => c.id === event.calendarId)?.color || 'var(--accent)'
  )
  const open = useCalendarStore((s) => s.openModal)
  const active = !event.isAllDay && start <= now && now < end
  const title = event.title || t('surface.newEvent')
  return (
    <button
      className={styles.event}
      data-past={end <= now}
      data-overlap={overlap || undefined}
      aria-description={overlap ? t('today.concurrent') : undefined}
      style={{ '--event': color } as React.CSSProperties}
      onClick={() => open(undefined, undefined, event.id)}
    >
      <span className={styles.time}>
        {event.isAllDay ? (
          t('modals.eventPreview.allDay')
        ) : (
          <>
            {homeDayKey(new Date(start)) < day ? '…' : clock(start)}
            {!compact && <small>{end > +homeMidnight(addDays(day, 1)) ? '…' : clock(end)}</small>}
          </>
        )}
      </span>
      <span className={styles.details}>
        <strong title={title}>{title}</strong>
        {!compact && event.location && (
          <small title={event.location}>
            <MapPin size={12} />
            {event.location}
          </small>
        )}
        {active && !compact && (
          <progress aria-label={title} value={now - start} max={end - start} />
        )}
      </span>
      {!compact && (active || next) && (
        <span className={styles.badge}>{active ? t('today.now') : t('today.next')}</span>
      )}
    </button>
  )
}
export function TodayTimeline({
  day,
  now,
  timed,
  overnight,
  allDay,
  gaps,
  next,
  openGap,
}: {
  day: string
  now: number
  timed: Appointment[]
  overnight: Appointment[]
  allDay: Appointment[]
  gaps: Interval[]
  next?: Appointment
  openGap: (gap: Interval) => void
}): JSX.Element {
  const { t } = useTranslation('calendar')
  const format = useSettingsStore((s) => s.timeFormat)
  const clock = (ms: number) => formatHomeClock(new Date(ms), format)
  const [past, setPast] = useState(false),
    [expanded, setExpanded] = useState(false)
  const earlier = timed.filter((item) => item.end <= now).length
  const visible = earlier >= 3 && !past ? timed.filter((item) => item.end > now) : timed
  const timeline: { at: number; content: JSX.Element }[] = []
  for (const { start, depart, event } of [...visible, ...overnight]) {
    if (depart < start && homeDayKey(new Date(depart)) === day)
      timeline.push({
        at: depart,
        content: (
          <div className={styles.depart} key={`travel-${event.id}`}>
            <Timer size={14} />
            {t('today.depart', { time: clock(depart) })} ·{' '}
            {formatTravelDuration((start - depart) / MINUTE)}
            <span>{event.title}</span>
          </div>
        ),
      })
  }
  let until = -Infinity
  visible.forEach((item, index) => {
    const { start, end, event } = item
    const overlap = start < until || visible[index + 1]?.start < end
    until = Math.max(until, end)
    timeline.push({
      at: start,
      content: (
        <EventRow
          key={event.id}
          item={item}
          now={now}
          day={day}
          next={item === next}
          overlap={overlap}
        />
      ),
    })
  })
  timeline.push({
    at: now,
    content: (
      <div
        className={styles.now}
        key="now"
        data-component="today-now"
        tabIndex={-1}
        aria-label={`${t('today.now')} ${clock(now)}`}
      >
        {clock(now)}
      </div>
    ),
  })
  for (const gap of gaps)
    timeline.push({
      at: gap.start,
      content: (
        <button className={styles.gap} key={`gap-${gap.start}`} onClick={() => openGap(gap)}>
          <CirclePlus size={15} />
          {t('today.free', {
            duration: formatTravelDuration((gap.end - gap.start) / MINUTE),
          })}{' '}
          · {clock(gap.start)} – {clock(gap.end)}
        </button>
      ),
    })
  return (
    <>
      {allDay.slice(0, expanded ? undefined : 3).map((item) => (
        <EventRow key={item.event.id} day={day} item={item} now={now} />
      ))}
      {allDay.length > 3 && (
        <button
          className={styles.overdueToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRight size={14} />
          {expanded
            ? t('views.week.less')
            : t('views.week.moreCount', { count: allDay.length - 3 })}
        </button>
      )}
      {earlier >= 3 && (
        <button
          className={styles.overdueToggle}
          aria-expanded={past}
          onClick={() => setPast(!past)}
        >
          <ChevronRight size={14} />
          {t('today.earlier', { count: earlier })}
        </button>
      )}
      {timeline.sort((a, b) => a.at - b.at).map((item) => item.content)}
    </>
  )
}

// A sticky sibling of the page, not a viewport overlay: it stays within
// Today even when a sidebar is open and gets its own space at the bottom.
export function JumpToNow({
  scroll,
}: {
  scroll: RefObject<HTMLDivElement | null>
}): JSX.Element | null {
  const { t } = useTranslation('calendar')
  const [away, setAway] = useState(false)
  useEffect(() => {
    const root = scroll.current!
    const node = root.querySelector('[data-component="today-now"]')!
    const observer = new IntersectionObserver(([entry]) => setAway(!entry.isIntersecting), {
      root,
      rootMargin: '-10px 0px -80px',
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [scroll])
  return away ? (
    <button
      className={styles.jump}
      onClick={() => {
        const node = scroll.current?.querySelector<HTMLElement>('[data-component="today-now"]')
        node?.focus({ preventScroll: true })
        node?.scrollIntoView({ block: 'center' })
      }}
    >
      <ArrowUpDown size={14} />
      {t('today.jump')}
    </button>
  ) : null
}
