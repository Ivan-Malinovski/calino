import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '@/types'
import { appointments, busyIntervals, dayWindow, MINUTE, openings, suggest } from '../availability'

const event: CalendarEvent = {
  id: 'e',
  calendarId: 'c',
  title: 'Meeting',
  start: '2026-12-14T12:00Z',
  end: '2026-12-14T13:00Z',
  isAllDay: false,
}

describe('Today availability', () => {
  it('reserves travel, ignores cancelled entries, and displays free events without blocking time', () => {
    const items = appointments([
      { ...event, travelDuration: 30 },
      { ...event, eventStatus: 'CANCELLED' },
      { ...event, transparency: 'transparent' },
      { ...event, type: 'task' },
    ])
    expect(items).toHaveLength(2)
    expect(busyIntervals(items)).toMatchObject([
      { start: Date.parse('2026-12-14T11:30Z'), end: Date.parse(event.end) },
    ])
  })
  it('blocks every day of an inclusive all-day event, even over a clock change', () => {
    const busy = busyIntervals(
      appointments([{ ...event, isAllDay: true, start: '2026-03-07', end: '2026-03-09' }])
    )
    for (const day of ['07', '08', '09'])
      expect(openings(busy, dayWindow(`2026-03-${day}`))).toEqual([])
    const next = dayWindow('2026-03-10')
    expect(openings(busy, next)).toEqual([next])
  })
  it('merges nested, overlapping and touching intervals before offering the nearest fits', () => {
    const span = (start: number, end: number) => ({ start: start * MINUTE, end: end * MINUTE })
    const gaps = openings(
      [span(85, 100), span(-30, 20), span(80, 90), span(5, 10), span(100, 110)],
      span(0, 180)
    )
    expect(gaps).toEqual([span(20, 80), span(110, 180)])
    expect(suggest(gaps, span(80, 125), 15)).toEqual([span(35, 80), span(125, 170)])
    expect(suggest(gaps, span(80, 140), 15)).toEqual([])
  })
})

describe('Scheduling hours', () => {
  it('distinguishes weekends and excluded dates using the literal home weekday', () => {
    const hours = {
      weekdays: { start: '10:15', end: '13:15', allDay: false },
      weekends: { start: '12:00', end: '13:30', allDay: false },
      excludedDays: [0],
    }
    const length = (day: string) => {
      const range = dayWindow(day, hours)
      return (range.end - range.start) / MINUTE
    }
    expect(length('2026-12-18')).toBe(180)
    expect(length('2026-12-19')).toBe(90)
    expect(length('2026-12-20')).toBe(0)
    hours.weekends.allDay = true
    expect(length('2026-12-19')).toBe(1440)
    expect(length('2026-12-20')).toBe(0)
  })
})
