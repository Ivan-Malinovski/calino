import { toEventInstant } from '@/lib/datetime'
import type { CalendarEvent } from '@/types'

/**
 * An override made from a generated occurrence is stored under that
 * occurrence's id (`uid-…T15:20:00.000Z`). The server hands it back with a
 * zoned RECURRENCE-ID, which parses as `uid-…T16:20:00`: the same occurrence
 * under a new id. An open preview or editor then no longer finds it and falls
 * back to the series master, so keep the id already in the store.
 */
export function keepStoredOverrideId(
  incoming: CalendarEvent,
  stored: ReadonlyMap<string, CalendarEvent>
): CalendarEvent {
  if (!incoming.recurrenceId || stored.has(incoming.id)) return incoming

  const instant = toEventInstant(incoming.recurrenceId, incoming.timezone).getTime()
  for (const candidate of stored.values()) {
    if (
      candidate.recurrenceId &&
      candidate.recurrenceMasterId === incoming.recurrenceMasterId &&
      toEventInstant(candidate.recurrenceId, candidate.timezone).getTime() === instant
    ) {
      return { ...incoming, id: candidate.id }
    }
  }
  return incoming
}
