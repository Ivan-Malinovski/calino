import { eventLastDay } from '@/features/calendar/lib/multiDayFragments'
import { send, type Action, type Model } from './miniBridge'
import { useEffect, useEffectEvent, useState } from 'react'
import { addDays, addMonths, format, parseISO, startOfMonth, startOfWeek } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { parseNaturalLanguage } from '@/features/nlp'
import { quickAddToItem } from '@/features/commandPalette/hooks/useCommandPalette'
import { formatDisplayDate, formatEventTime, toEventInstant } from '@/lib/datetime'
import { homeDayKey } from '@/lib/homeTimezone'

const key = (date: Date): string => format(date, 'yyyy-MM-dd')
// The owner computes the view; only display data crosses to the popup.
export default function MiniCalendar(): null {
  const { t } = useTranslation(['calendar', 'common'])
  const [date, setDate] = useState(() => parseISO(homeDayKey(new Date())))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const weekStartsOn = useSettingsStore((s) => s.firstDayOfWeek)
  const clock = useSettingsStore((s) => s.timeFormat)
  const calendars = useCalendarStore((s) => s.calendars)
  useCalendarStore((s) => s.events)
  const range = useCalendarStore((s) => s.getEventsForDateRange)
  const { createEvent } = useCalDAV()
  const start = startOfWeek(startOfMonth(date), { weekStartsOn })
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const events = range(key(start), key(addDays(start, 48)), true)
    .filter((e) => e.type !== 'journal')
    .map((e) => ({
      event: e,
      day: e.isAllDay ? e.start.slice(0, 10) : homeDayKey(toEventInstant(e.start, e.timezone)),
      last: e.isAllDay ? e.end.slice(0, 10) : homeDayKey(eventLastDay(e)),
      color: calendars.find((c) => c.id === e.calendarId)?.color,
    }))
    .sort((a, b) => a.event.start.localeCompare(b.event.start))
  // Keep the full grid's dots, but only list events overlapping these seven local dates.
  const firstDay = key(date)
  const afterWeek = key(addDays(date, 7))
  const upcoming = events.filter((e) => e.last >= firstDay && e.day < afterWeek)
  const save = async (draft: string): Promise<void> => {
    if (!draft.trim() || busy) return
    setBusy(true)
    try {
      const qa = parseNaturalLanguage(draft, { defaultDate: new Date(date) })
      const { addEvent, openModal } = useCalendarStore.getState()
      const result = await quickAddToItem(
        qa,
        draft,
        calendars,
        addEvent,
        createEvent,
        openModal
      ).onSelect()
      if (!result?.success) {
        setMessage(result?.message ?? '')
        return
      }
      // Show the day it landed on, which a typed date can put far from here.
      const day = qa.isAllDay ? key(qa.startDate) : homeDayKey(qa.startDate)
      setDate(parseISO(day))
      setMessage(`${result.message} · ${formatDisplayDate(parseISO(day), 'PPP')}`)
      send({ saved: draft })
    } finally {
      setBusy(false)
    }
  }
  const publish = useEffectEvent(() => {
    const css = getComputedStyle(document.documentElement)
    const model: Model = {
      month: formatDisplayDate(date, 'MMMM yyyy'),
      date: key(date),
      heading: formatDisplayDate(date, 'PPPP'),
      weekdays: days.slice(0, 7).map((d) => formatDisplayDate(d, 'EEE')),
      labels: {
        mini: t('collections.mini'),
        previous: t('common:actions.previous'),
        next: t('common:actions.next'),
        today: t('common:actions.today'),
        expand: t('collections.open'),
        close: t('common:actions.close'),
        input: t('modals.quickAdd.placeholderSimple'),
      },
      theme: Object.fromEntries(
        ['--ink', '--panel', '--accent', '--line', '--color-scrollbar', '--color-scrollbar-hover']
          .map((k) => [k, css.getPropertyValue(k)])
          .filter(([, v]) => v.trim())
      ),
      days: days.map((d) => ({
        id: key(d),
        number: d.getDate(),
        muted: d.getMonth() !== date.getMonth(),
        colors: events
          .filter((e) => e.day <= key(d) && e.last >= key(d))
          .slice(0, 3)
          .map((e) => e.color),
      })),
      agenda: upcoming.map(({ event, day, color }, i) => ({
        heading:
          day > key(date) && day !== upcoming[i - 1]?.day
            ? formatDisplayDate(parseISO(day), 'PPPP')
            : '',
        time: event.isAllDay ? '' : formatEventTime(event.start, event.timezone, clock),
        title: event.title,
        color,
      })),
      busy,
      message,
    }
    send(model)
  })
  useEffect(() => {
    publish()
  })
  const receive = useEffectEvent((action: Action) => {
    setMessage('')
    switch (action.type) {
      case 'ready':
        publish()
        break
      case 'select':
        setDate(parseISO(action.value))
        break
      case 'next':
        setDate((d) => addMonths(d, 1))
        break
      case 'previous':
        setDate((d) => addMonths(d, -1))
        break
      case 'today':
        setDate(parseISO(homeDayKey(new Date())))
        break
      case 'save':
        void save(action.value)
        break
    }
  })
  useEffect(() => {
    const listener = (e: Event) => receive((e as CustomEvent<Action>).detail)
    window.addEventListener('calino-message', listener)
    return () => window.removeEventListener('calino-message', listener)
  }, [])
  return null
}
