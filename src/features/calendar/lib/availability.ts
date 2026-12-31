import { addDays, toEventInstant } from '@/lib/datetime'
import { homeMidnight, parseHomeWall } from '@/lib/homeTimezone'
import { DEFAULT_SCHEDULING_HOURS } from '@/lib/schedulingHours'
import type { CalendarEvent } from '@/types'

export const MINUTE = 60_000
export interface Interval {
  start: number
  end: number
}
export interface Appointment extends Interval {
  event: CalendarEvent
  depart: number
}

/** Work in instants, not wall-clock minutes. Stored all-day end dates are inclusive. */
export function appointments(events: CalendarEvent[]): Appointment[] {
  return events
    .flatMap((event) => {
      if ((event.type && event.type !== 'event') || event.eventStatus === 'CANCELLED') return []
      const start = event.isAllDay
        ? +homeMidnight(event.start.slice(0, 10))
        : +toEventInstant(event.start, event.timezone)
      const end = event.isAllDay
        ? +homeMidnight(addDays(event.end.slice(0, 10), 1))
        : +toEventInstant(event.end, event.timezone)
      if (!Number.isFinite(start) || !Number.isFinite(end)) return []
      const travel = event.isAllDay ? 0 : Math.max(0, event.travelDuration ?? 0)
      return [{ event, start, end, depart: start - travel * MINUTE }]
    })
    .sort((a, b) => a.start - b.start || a.end - b.end)
}

export function appointmentsInDay(items: Appointment[], key: string) {
  const start = +homeMidnight(key),
    end = +homeMidnight(addDays(key, 1))
  return items.filter((i) => i.start < end && (i.end > start || i.start >= start))
}

export function busyIntervals(items: Appointment[]) {
  return items
    .filter(({ event }) => event.transparency !== 'transparent')
    .map(({ event, depart, end }) => ({ event, start: depart, end }))
    .filter((i) => i.start < i.end)
}

export function dayWindow(key: string, hours = DEFAULT_SCHEDULING_HOURS): Interval {
  // Read the weekday of the literal home date, not the device date of its midnight.
  const day = new Date(key).getUTCDay()
  if (hours.excludedDays.includes(day)) return { start: 0, end: 0 }
  const range = day === 0 || day === 6 ? hours.weekends : hours.weekdays
  if (range.allDay) return { start: +homeMidnight(key), end: +homeMidnight(addDays(key, 1)) }
  return {
    start: +parseHomeWall(`${key}T${range.start}:00`),
    end: +parseHomeWall(`${key}T${range.end}:00`),
  }
}

/** Merge overlaps (including nested events) while taking the complement. */
export function openings(busy: Interval[], window: Interval): Interval[] {
  const gaps: Interval[] = []
  let cursor = Math.ceil(window.start / MINUTE) * MINUTE
  for (const { start, end } of [...busy].sort((a, b) => a.start - b.start)) {
    if (start >= window.end) break
    if (end <= cursor || end <= start) continue
    const until = Math.floor(start / MINUTE) * MINUTE
    if (until > cursor) gaps.push({ start: cursor, end: until })
    cursor = Math.ceil(end / MINUTE) * MINUTE
  }
  if (cursor < window.end) gaps.push({ start: cursor, end: window.end })
  return gaps
}

/** One nearest fit per gap, reserving travel before the proposed start. */
export function suggest(gaps: Interval[], desired: Interval, travelMinutes = 0): Interval[] {
  const duration = desired.end - desired.start
  if (duration <= 0) return []
  return gaps
    .flatMap((gap) => {
      const first = gap.start + travelMinutes * MINUTE
      const last = gap.end - duration
      if (last < first) return []
      const start = Math.max(first, Math.min(last, desired.start))
      return [{ start, end: start + duration }]
    })
    .sort((a, b) => Math.abs(a.start - desired.start) - Math.abs(b.start - desired.start))
}
