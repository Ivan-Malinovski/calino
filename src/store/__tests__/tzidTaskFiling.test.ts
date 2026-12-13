import { describe, it, expect, beforeEach } from 'vitest'
import { formatInTimeZone } from 'date-fns-tz'
import { useCalendarStore, getTasksForDay } from '../calendarStore'
import { makeRecurringTask } from '@/lib/__tests__/fixtures'
import { homeTimezone } from '@/lib/homeTimezone'
import { toEventInstant } from '@/lib/datetime'

describe('issue 126 — TZID task due-day filing', () => {
  beforeEach(() => {
    const store = useCalendarStore.getState()
    store.events.forEach((e) => store.deleteEvent(e.id))
  })

  it('files a 23:00 New York daily task on the home day it falls on', () => {
    useCalendarStore.getState().addEvent(
      makeRecurringTask('FREQ=DAILY', {
        id: 'nyc-task',
        uid: 'nyc-task',
        calendarId: 'default',
        title: 'NYC late task',
        isAllDay: false,
        timezone: 'America/New_York',
        start: '2026-08-03T23:00:00',
        end: '2026-08-03T23:30:00',
        dueDate: '2026-08-03T23:30:00',
        rruleString: 'FREQ=DAILY',
      })
    )

    const events = useCalendarStore.getState().events
    // 23:30 in New York is 03:30Z, which is still Aug 3 in New York and
    // 05:30 Aug 4 in Copenhagen. A task belongs to the day the viewer sees it
    // due on — the same day the calendar grid and the due label use.
    const instant = toEventInstant('2026-08-03T23:30:00', 'America/New_York')
    const dueDay = formatInTimeZone(instant, homeTimezone(), 'yyyy-MM-dd')

    const onDueDay = getTasksForDay(events, dueDay)
    expect(onDueDay.some((e) => e.id.startsWith('nyc-task-'))).toBe(true)
    // The series starts on that day, so the cell before it holds nothing.
    expect(getTasksForDay(events, dueDay === '2026-08-03' ? '2026-08-02' : '2026-08-03')).toEqual(
      []
    )
  })
})
