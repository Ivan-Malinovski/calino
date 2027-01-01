import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { render } from '@/test/caldavRender'
import { format, parseISO } from 'date-fns'
import { EventPreviewPopup } from '../components/EventPreviewPopup'
import { saveEventEdit } from '../lib/eventEdits'
import * as rawIcsStore from '@/lib/rawIcsStore'
import { useCalendarStore } from '@/store/calendarStore'
import { formatInZone } from '@/lib/datetime'
import type { CalendarEvent } from '@/types'

const position = { x: 100, y: 200 }
const stored = (id: string): CalendarEvent | undefined =>
  useCalendarStore.getState().events.find((e) => e.id === id)
const day = (iso: string): string => format(parseISO(iso), 'yyyy-MM-dd')
const time = (iso: string): string => format(parseISO(iso), 'HH:mm')

function open(event: CalendarEvent, clickedEventId = event.id): void {
  render(<EventPreviewPopup event={event} position={position} clickedEventId={clickedEventId} />)
}
// Opens the field showing `text`, then changes the input holding `value`.
function edit(text: string | RegExp, value: string, next: string): void {
  fireEvent.click(screen.getByText(text))
  fireEvent.change(screen.getByDisplayValue(value), { target: { value: next } })
}
const save = (scope?: string): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  if (scope) fireEvent.click(screen.getByRole('button', { name: scope }))
}
const add = (event: CalendarEvent): CalendarEvent => {
  useCalendarStore.getState().addEvent(event)
  return event
}

describe('saving event edits', () => {
  beforeEach(() => {
    const store = useCalendarStore.getState()
    store.events.forEach((e) => store.deleteEvent(e.id))
    store.calendars.forEach((c) => store.deleteCalendar(c.id))
    store.addCalendar({
      id: 'default',
      name: 'Default Calendar',
      color: '#4285F4',
      isVisible: true,
      isDefault: true,
      showTasksInViews: true,
    })
  })

  it.each(['this', 'future'] as const)(
    'preserves verified legacy conference metadata in a new %s component',
    async (mode) => {
      const master = add({
        id: 'legacy',
        uid: 'legacy',
        title: 'Meeting',
        start: '2026-03-02T10:00:00.000Z',
        end: '2026-03-02T11:00:00.000Z',
        calendarId: 'default',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
        etag: 'v1',
        resourceHref: 'https://calendar.test/legacy.ics',
      })
      const lines = [
        'CONFERENCE;LABEL=Team:https://example.com/team',
        'X-GOOGLE-CONFERENCE:https://example.com/google',
      ]
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:legacy',
        'DTSTART:20260302T100000Z',
        'DTEND:20260302T110000Z',
        'RRULE:FREQ=WEEKLY',
        ...lines,
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n')
      const read = vi.spyOn(rawIcsStore, 'getRawIcs').mockResolvedValue({ ics, etag: 'v1' })
      const writers = {
        saveRecurrenceOverride: vi.fn(async () => {}),
        updateCalDAVEvent: vi.fn(async () => {}),
        createCalDAVEvent: vi.fn(async () => {}),
      }
      try {
        const start = '2026-03-16T10:00:00.000Z'
        await saveEventEdit(
          {
            event: master,
            clickedEventId: `legacy-${start}`,
            occurrence: { start, end: '2026-03-16T11:00:00.000Z' },
          },
          { title: 'Edited' },
          mode,
          writers
        )
        if (mode === 'this')
          expect(writers.saveRecurrenceOverride).toHaveBeenCalledWith(
            'default',
            expect.anything(),
            expect.objectContaining({ conferenceProperties: lines })
          )
        else
          expect(writers.createCalDAVEvent).toHaveBeenCalledWith(
            'default',
            expect.objectContaining({ conferenceProperties: lines })
          )
      } finally {
        read.mockRestore()
      }
    }
  )

  it('"All events" keeps the new wall time across a daylight saving change', async () => {
    const master = add({
      id: 'summer',
      title: 'Standup',
      start: '2026-07-06T10:00:00',
      end: '2026-07-06T11:00:00',
      timezone: 'Europe/Copenhagen',
      calendarId: 'default',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    // A winter occurrence, 10:00 in Copenhagen.
    const slot = '2026-12-28T09:00:00.000Z'
    open(master, `summer-${slot}`)

    fireEvent.click(screen.getByText(`${time(slot)} - ${time('2026-12-28T10:00:00.000Z')}`))
    const next = '15:00'
    fireEvent.change(screen.getByDisplayValue(time(slot)), { target: { value: next } })
    save('All events')

    const wall = formatInZone(new Date(`2026-12-28T${next}:00`), 'Europe/Copenhagen', 'HH:mm')
    await waitFor(() => expect(stored('summer')?.start).toBe(`2026-07-06T${wall}:00`))
    expect(stored('summer')?.end).toContain('2026-07-06T')
  })

  it('"All events" saves a series in a zone only its file defines', async () => {
    const master = add({
      id: 'custom',
      title: 'Standup',
      start: '2026-07-06T10:00:00',
      end: '2026-07-06T11:00:00',
      timezone: 'Customized Time Zone',
      calendarId: 'default',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    // Such a wall clock is read in the device zone.
    const slot = new Date('2026-07-13T10:00:00').toISOString()
    open(master, `custom-${slot}`)

    edit('10:00 - 11:00', '10:00', '15:00')
    save('All events')

    await waitFor(() => expect(stored('custom')?.start).toBe('2026-07-06T15:00:00'))
    expect(stored('custom')?.end).toBe('2026-07-06T16:00:00')
  })

  it('moves a one-day all-day event to another day', async () => {
    const event = add({
      id: 'holiday',
      title: 'Holiday',
      start: '2026-03-15T00:00:00',
      end: '2026-03-15T00:00:00',
      calendarId: 'default',
      isAllDay: true,
    })
    open(event)

    edit(/15\/03\/2026/, '2026-03-15', '2026-03-17')
    save()

    await waitFor(() => expect(stored('holiday')?.start).toContain('2026-03-17'))
    expect(stored('holiday')?.end).toContain('2026-03-17')
  })

  it('keeps the time of a moved occurrence when only its date changes', async () => {
    const slot = '2026-03-16T10:00:00.000Z'
    const master = add({
      id: 'series',
      title: 'Weekly',
      start: '2026-03-02T10:00:00.000Z',
      end: '2026-03-02T11:00:00.000Z',
      calendarId: 'default',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    const moved = add({
      ...master,
      id: `series-${slot}`,
      start: '2026-03-17T14:00:00.000Z',
      end: '2026-03-17T15:00:00.000Z',
      recurrence: undefined,
      recurrenceId: slot,
      recurrenceMasterId: 'series',
    })
    open(moved)

    edit(/17\/03\/2026/, day(moved.start), '2026-03-19')
    save()

    await waitFor(() => expect(day(stored(moved.id)!.start)).toBe('2026-03-19'))
    expect(time(stored(moved.id)!.start)).toBe(time(moved.start))
  })

  it('keeps a recurring task occurrence on its own day when its time changes', async () => {
    const master = add({
      id: 'chore',
      type: 'task',
      title: 'Water plants',
      start: '2026-03-02T09:00:00.000Z',
      end: '2026-03-02T09:00:00.000Z',
      dueDate: '2026-03-02T09:00:00.000Z',
      calendarId: 'default',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    const instance = 'chore-2026-03-16T09:00:00.000Z'
    open(master, instance)

    // The occurrence's own clock time, which is after a US clock change.
    const shown = time('2026-03-16T09:00:00.000Z')
    fireEvent.click(screen.getByText(shown))
    fireEvent.change(screen.getByDisplayValue(shown), { target: { value: '18:00' } })
    save('This task only')

    await waitFor(() => expect(stored(instance)?.dueDate).toBeDefined())
    expect(day(stored(instance)!.dueDate!)).toBe('2026-03-16')
  })

  it('keeps the start of a multi-day task when its due date moves', async () => {
    const task = add({
      id: 'report',
      type: 'task',
      title: 'Report',
      start: '2026-03-10T09:00:00.000Z',
      end: '2026-03-15T12:00:00.000Z',
      dueDate: '2026-03-15T12:00:00.000Z',
      calendarId: 'default',
      isAllDay: false,
    })
    open(task)

    edit(/15\/03\/2026/, '2026-03-15', '2026-03-16')
    save()

    await waitFor(() => expect(day(stored('report')!.dueDate!)).toBe('2026-03-16'))
    expect(day(stored('report')!.start)).toBe('2026-03-11')
  })

  it('clears the description of a single occurrence', async () => {
    const master = add({
      id: 'noted',
      title: 'Review',
      description: 'Old note',
      start: '2026-03-02T10:00:00.000Z',
      end: '2026-03-02T11:00:00.000Z',
      calendarId: 'default',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    const instance = 'noted-2026-03-16T10:00:00.000Z'
    open(master, instance)

    edit('Old note', 'Old note', '')
    save('This event only')

    await waitFor(() => expect(stored(instance)).toBeDefined())
    expect(stored(instance)?.description).toBeUndefined()
    expect(stored('noted')?.description).toBe('Old note')
  })
})
