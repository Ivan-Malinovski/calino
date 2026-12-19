import { memo, useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { formatDisplayDate } from '@/lib/datetime'
import { formatHomeClock, homeMinutes } from '@/lib/homeTimezone'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalendarStore } from '@/store/calendarStore'
import { lunarPhase, skyPhase } from '../lib/todaySky'
import { MINUTE, type Appointment } from '../lib/availability'
import type { Motif } from '../lib/todayArtwork'
import { TodayCard } from './TodayCard'
import { TodayLandscape } from './TodayLandscape'
import styles from './TodayView.module.css'

const Landscape = memo(TodayLandscape)
function Artwork(props: Parameters<typeof TodayLandscape>[0]): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const motion = useSettingsStore((s) => s.todayMotion)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (!motion) return
    let visible = true
    const refresh = () => setPaused(document.hidden || !visible)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      refresh()
    })
    observer.observe(ref.current!)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [motion])
  return (
    <div
      ref={ref}
      className={`${styles.art} ${motion ? styles.moving : ''}`}
      data-paused={paused || undefined}
    >
      <Landscape {...props} />
    </div>
  )
}
export function TodayBanner({
  day,
  now,
  motif,
  active,
  focus,
  firstTomorrow,
  finished,
  empty,
}: {
  day: string
  now: Date
  motif?: Motif
  active: number
  focus?: Appointment
  firstTomorrow?: Appointment
  finished: boolean
  empty: boolean
}): JSX.Element {
  const { t, i18n } = useTranslation('calendar')
  const [alternate, setAlternate] = useState(0)
  const southern = useSettingsStore((s) => s.todaySouthernSeasons)
  const location = useSettingsStore((s) => s.todayLocation)
  const phase = skyPhase(now, homeMinutes(now) / 60, location)
  const timeFormat = useSettingsStore((s) => s.timeFormat)
  const open = useCalendarStore((s) => s.openModal)
  const clock = (ms: number) => formatHomeClock(new Date(ms), timeFormat)
  const relative = (at: number) => {
    const minutes = Math.max(1, Math.ceil((at - +now) / MINUTE))
    const format = new Intl.RelativeTimeFormat(i18n.language, { style: 'short' })
    return minutes < 60
      ? format.format(minutes, 'minute')
      : format.format(Math.round(minutes / 6) / 10, 'hour')
  }
  function status(item: Appointment) {
    if (item.event.isAllDay) return t('modals.eventPreview.allDay')
    if (item.start <= +now)
      return active > 1
        ? t('today.simultaneous', { count: active })
        : t('today.ends', { when: relative(item.end) })
    if (item.depart < item.start)
      return item.depart <= +now ? t('today.go') : t('today.leave', { when: relative(item.depart) })
    return `${t('today.next')} ${relative(item.start)}`
  }
  const tomorrow = finished && firstTomorrow
  const target = focus ?? tomorrow
  return (
    <TodayCard card="banner" phase={phase} shuffle={() => setAlternate((n) => n + 1)}>
      <Artwork
        phase={phase}
        day={day}
        motif={motif}
        alternate={alternate}
        southern={southern}
        moon={phase === 'night' ? lunarPhase(Math.floor(+now / 3600000) * 3600000) : undefined}
      />
      <div className={styles.copy}>
        <time className={styles.kicker} dateTime={now.toISOString()}>
          {clock(+now)}
        </time>
        <h1>{formatDisplayDate(day, 'EEEE, MMMM d')}</h1>
        {target ? (
          <button onClick={() => open(undefined, undefined, target.event.id)}>
            <span>{focus ? status(focus) : t('today.done')}</span>
            <strong>
              {focus
                ? focus.event.title || t('surface.newEvent')
                : t('today.startsTomorrow', { time: clock(target.start) })}
            </strong>
            <ChevronRight size={16} />
          </button>
        ) : (
          <span>{finished ? t('today.done') : empty ? t('today.noEvents') : t('today.clear')}</span>
        )}
      </div>
    </TodayCard>
  )
}
