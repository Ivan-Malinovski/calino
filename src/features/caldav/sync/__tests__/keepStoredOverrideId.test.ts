import { describe, it, expect } from 'vitest'
import { keepStoredOverrideId } from '../keepStoredOverrideId'
import { makeEvent } from '@/lib/__tests__/fixtures'
import type { CalendarEvent } from '@/types'

const override = (recurrenceId: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  makeEvent({
    id: `series-${recurrenceId}`,
    uid: 'series',
    recurrenceMasterId: 'series',
    recurrenceId,
    ...extra,
  })

const stored = override('2026-12-13T15:20:00.000Z')
const index = new Map([[stored.id, stored]])

describe('keepStoredOverrideId', () => {
  it('keeps the stored id when the server returns the occurrence in a zone', () => {
    const incoming = override('2026-12-13T16:20:00', { timezone: 'Europe/Copenhagen' })

    expect(keepStoredOverrideId(incoming, index)).toEqual({ ...incoming, id: stored.id })
  })

  it('leaves another occurrence of the series alone', () => {
    const incoming = override('2026-12-20T16:20:00', { timezone: 'Europe/Copenhagen' })

    expect(keepStoredOverrideId(incoming, index)).toBe(incoming)
  })

  it('leaves the same moment in another series alone', () => {
    const incoming = override('2026-12-13T16:20:00', {
      id: 'other-2026-12-13T16:20:00',
      recurrenceMasterId: 'other',
      timezone: 'Europe/Copenhagen',
    })

    expect(keepStoredOverrideId(incoming, index)).toBe(incoming)
  })
})
