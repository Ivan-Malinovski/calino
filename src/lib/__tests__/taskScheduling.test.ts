// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  buildTaskDragPatch,
  buildTaskMovePatch,
  taskMoveTargets,
  taskStartDayForDueDay,
} from '../taskScheduling'
import type { CalendarEvent } from '@/types'

const NOW = new Date('2026-08-12T10:00:00')

function task(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 't1',
    calendarId: 'cal',
    title: 'Task',
    start: '2026-08-12T09:00',
    end: '2026-08-12T09:30',
    isAllDay: false,
    type: 'task',
    dueDate: '2026-08-12',
    ...overrides,
  } as CalendarEvent
}

describe('taskMoveTargets', () => {
  it('offers tomorrow for a task due today', () => {
    expect(taskMoveTargets(task(), NOW)).toEqual(['tomorrow', 'nextWeek'])
  })

  it('offers today for an overdue task', () => {
    expect(taskMoveTargets(task({ dueDate: '2026-08-10' }), NOW)).toEqual(['today', 'nextWeek'])
  })

  it('offers today for a future task', () => {
    expect(taskMoveTargets(task({ dueDate: '2026-08-20' }), NOW)).toEqual(['today', 'nextWeek'])
  })

  it('offers today for a task with no due date', () => {
    expect(taskMoveTargets(task({ dueDate: undefined }), NOW)).toEqual(['today', 'nextWeek'])
  })

  it('offers nothing for a repeating task', () => {
    expect(taskMoveTargets(task({ rruleString: 'FREQ=WEEKLY' }), NOW)).toEqual([])
    expect(taskMoveTargets({ ...task(), occurrenceStart: '2026-08-12T09:00' }, NOW)).toEqual([])
  })
})

describe('buildTaskMovePatch', () => {
  it('moves an all-day due date to tomorrow', () => {
    expect(buildTaskMovePatch(task(), 'tomorrow', NOW).dueDate).toBe('2026-08-13')
  })

  it('pulls an overdue task to today', () => {
    expect(buildTaskMovePatch(task({ dueDate: '2026-08-01' }), 'today', NOW).dueDate).toBe(
      '2026-08-12'
    )
  })

  it('counts next week from the due date, landing on the same weekday', () => {
    // 2026-08-20 is a Thursday; +7 days is Thursday 2026-08-27.
    const patch = buildTaskMovePatch(task({ dueDate: '2026-08-20' }), 'nextWeek', NOW)
    expect(patch.dueDate).toBe('2026-08-27')
  })

  it('counts next week from today for an overdue task, never landing in the past', () => {
    // Counting from the stale due date would give 2026-07-08 — still overdue.
    const patch = buildTaskMovePatch(task({ dueDate: '2026-07-01' }), 'nextWeek', NOW)
    expect(patch.dueDate).toBe('2026-08-19')
  })

  it('counts next week from today when there is no due date', () => {
    const patch = buildTaskMovePatch(task({ dueDate: undefined }), 'nextWeek', NOW)
    expect(patch.dueDate).toBe('2026-08-19')
  })

  it('preserves the time on a timed due date', () => {
    const patch = buildTaskMovePatch(task({ dueDate: '2026-08-12T17:30' }), 'tomorrow', NOW)
    expect(patch.dueDate).toBe('2026-08-13T17:30')
  })

  it('moves start and end with the due date, keeping times and duration', () => {
    const patch = buildTaskMovePatch(task(), 'tomorrow', NOW)
    expect(patch.start).toBe('2026-08-13T09:00')
    expect(patch.end).toBe('2026-08-13T09:30')
  })

  it('keeps a multi-day span intact', () => {
    const patch = buildTaskMovePatch(
      task({ dueDate: '2026-08-12', start: '2026-08-12', end: '2026-08-14' }),
      'tomorrow',
      NOW
    )
    expect(patch.start).toBe('2026-08-13')
    expect(patch.end).toBe('2026-08-15')
  })
})

describe('buildTaskDragPatch', () => {
  it('moves dueDate with a dragged floating timed task', () => {
    const patch = buildTaskDragPatch(
      task({
        start: '2026-08-12T09:00:00',
        end: '2026-08-12T09:00:00',
        dueDate: '2026-08-12T09:00:00',
      }),
      new Date(2026, 7, 13, 11, 30)
    )
    expect(patch).toEqual({
      start: '2026-08-13T11:30:00',
      end: '2026-08-13T11:30:00',
      dueDate: '2026-08-13T11:30:00',
      isAllDay: false,
    })
  })

  it('keeps a TZID task wall clock and its DTSTART→DUE span', () => {
    const patch = buildTaskDragPatch(
      task({
        timezone: 'America/New_York',
        start: '2026-08-12T09:00:00',
        end: '2026-08-12T17:00:00',
        dueDate: '2026-08-12T17:00:00',
      }),
      // 10:00 America/New_York on 13 August.
      new Date('2026-08-13T14:00:00.000Z')
    )
    expect(patch.start).toBe('2026-08-13T10:00:00')
    expect(patch.dueDate).toBe('2026-08-13T18:00:00')
    expect(patch.isAllDay).toBe(false)
  })

  it('keeps a UTC due date as a UTC instant', () => {
    const patch = buildTaskDragPatch(
      task({
        start: '2026-08-12T09:00:00.000Z',
        end: '2026-08-12T09:00:00.000Z',
        dueDate: '2026-08-12T09:00:00.000Z',
      }),
      new Date('2026-08-13T10:00:00.000Z')
    )
    expect(patch.start).toBe('2026-08-13T10:00:00.000Z')
    expect(patch.dueDate).toBe('2026-08-13T10:00:00.000Z')
  })

  it('turns an all-day task dropped into the timed grid into a timed task at the drop instant', () => {
    const patch = buildTaskDragPatch(
      task({ start: '2026-08-12', end: '2026-08-12', dueDate: '2026-08-12', isAllDay: true }),
      new Date(2026, 7, 13, 11, 30)
    )
    expect(patch.start).toBe('2026-08-13T11:30:00')
    expect(patch.dueDate).toBe('2026-08-13T11:30:00')
    expect(patch.isAllDay).toBe(false)
  })

  // Start and due on different days: the card is in the due day's column at
  // the start's time of day, so that is what the move is measured from.
  const spanning = task({
    start: '2026-08-10T09:00:00',
    end: '2026-08-14T17:00:00',
    dueDate: '2026-08-14T17:00:00',
  })

  it('moves a multi-day task only as far as its card travelled', () => {
    const patch = buildTaskDragPatch(spanning, new Date(2026, 7, 14, 10, 0))
    expect(patch.start).toBe('2026-08-10T10:00:00')
    expect(patch.dueDate).toBe('2026-08-14T18:00:00')
  })

  it('shifts both dates when a multi-day task changes column', () => {
    const patch = buildTaskDragPatch(spanning, new Date(2026, 7, 13, 9, 0))
    expect(patch.start).toBe('2026-08-09T09:00:00')
    expect(patch.dueDate).toBe('2026-08-13T17:00:00')
  })

  it('makes a multi-day all-day task due where it is dropped', () => {
    const patch = buildTaskDragPatch(
      task({ start: '2026-08-10', end: '2026-08-14', dueDate: '2026-08-14', isAllDay: true }),
      new Date(2026, 7, 14, 10, 0)
    )
    expect(patch.start).toBe('2026-08-10T10:00:00')
    expect(patch.dueDate).toBe('2026-08-14T10:00:00')
  })
})

describe('taskStartDayForDueDay', () => {
  it('keeps the gap between start and due', () => {
    const spanning = task({ start: '2026-08-10', dueDate: '2026-08-14', isAllDay: true })
    expect(taskStartDayForDueDay(spanning, '2026-08-17')).toBe('2026-08-13')
    expect(taskStartDayForDueDay(spanning, '2026-08-14')).toBe('2026-08-10')
  })

  it('lands on the drop day when start and due share a day', () => {
    expect(taskStartDayForDueDay(task(), '2026-08-20')).toBe('2026-08-20')
  })
})
