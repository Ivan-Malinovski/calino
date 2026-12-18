import { describe, it, expect } from 'vitest'
import { pendingGuardedEventIds } from '../pendingChanges'
import type { CalendarEvent } from '@/types'
import type { PendingChange } from '../../types'

function change(overrides: Partial<PendingChange>): PendingChange {
  return {
    id: 'pc-1',
    type: 'update',
    eventId: 'event-1',
    calendarId: 'cal-1',
    timestamp: '2026-07-31T09:00:00.000Z',
    retryCount: 0,
    ...overrides,
  }
}

describe('pendingGuardedEventIds', () => {
  it.each([true, false])('guards the master of a queued exception (shared href: %s)', (shared) => {
    const master = {
      id: 'series',
      uid: 'uid',
      calendarId: 'cal-1',
      resourceHref: '/series.ics',
    } as CalendarEvent
    const override = {
      ...master,
      id: 'one',
      recurrenceId: '2026-07-02',
      resourceHref: shared ? master.resourceHref : '/one.ics',
    }
    const ids = pendingGuardedEventIds(
      [change({ eventId: override.id, data: JSON.stringify(override) })],
      [master, override]
    )
    expect(ids).toEqual(new Set(['series', 'one']))
  })

  it('guards incoming siblings removed locally while a master update waits', () => {
    const master = {
      id: 'series',
      calendarId: 'cal-1',
      resourceHref: '/series.ics',
    } as CalendarEvent
    const removed = { ...master, id: 'removed', recurrenceId: '2026-07-02' }
    const ids = pendingGuardedEventIds(
      [change({ eventId: master.id, data: JSON.stringify(master) })],
      [master, removed]
    )
    expect(ids.has('removed')).toBe(true)
  })

  it('guards the event id of ordinary changes', () => {
    const ids = pendingGuardedEventIds([
      change({ eventId: 'a', type: 'update' }),
      change({ eventId: 'b', type: 'delete' }),
      change({ eventId: 'c', type: 'create' }),
    ])
    expect(ids).toEqual(new Set(['a', 'b', 'c']))
  })

  it('guards every member of a queued move, not just the master', () => {
    const ids = pendingGuardedEventIds([
      change({
        eventId: 'series',
        type: 'move',
        data: JSON.stringify({
          events: [{ id: 'series' }, { id: 'series-override-1' }],
          sourceCalendarId: 'cal-personal',
          sourceHref: 'https://dav.example/personal/series.ics',
        }),
      }),
    ])
    expect(ids).toEqual(new Set(['series', 'series-override-1']))
  })

  it('guards every member named by a delete-href cleanup', () => {
    // Until the stale source resource is gone, a sync could otherwise re-import
    // it and put the event back in its old calendar.
    const ids = pendingGuardedEventIds([
      change({
        eventId: 'series',
        type: 'delete-href',
        calendarId: 'cal-personal',
        data: JSON.stringify({
          href: 'https://dav.example/personal/series.ics',
          memberIds: ['series', 'series-override-1'],
        }),
      }),
    ])
    expect(ids).toEqual(new Set(['series', 'series-override-1']))
  })

  it('guards every member of a queued group create (move recovery)', () => {
    // The MoveLostSourceError recovery re-creates the whole recurrence group;
    // a sync racing the replay must not treat the local overrides as remotely
    // deleted just because the source collection no longer lists them.
    const ids = pendingGuardedEventIds([
      change({
        eventId: 'series',
        type: 'create',
        data: JSON.stringify({
          events: [
            { id: 'series', resourceHref: undefined, etag: undefined },
            { id: 'series-override-1', resourceHref: undefined, etag: undefined },
          ],
        }),
      }),
    ])
    expect(ids).toEqual(new Set(['series', 'series-override-1']))
  })

  it('falls back to the master id when the payload is malformed', () => {
    const ids = pendingGuardedEventIds([
      change({ eventId: 'series', type: 'move', data: 'not json' }),
    ])
    expect(ids).toEqual(new Set(['series']))
  })

  it('tolerates a payload missing its members', () => {
    const ids = pendingGuardedEventIds([
      change({ eventId: 'series', type: 'delete-href', data: JSON.stringify({ href: 'x' }) }),
      change({ eventId: 'other', type: 'move', data: JSON.stringify({}) }),
    ])
    expect(ids).toEqual(new Set(['series', 'other']))
  })

  it('returns an empty set for no changes', () => {
    expect(pendingGuardedEventIds([])).toEqual(new Set())
  })
})
