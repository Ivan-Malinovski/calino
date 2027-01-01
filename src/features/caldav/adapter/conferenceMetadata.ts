import type { CalendarEvent } from '@/types'
import { getRawIcs } from '@/lib/rawIcsStore'
import { conferencePropertiesFromResource } from '@/lib/conferenceLinks'
import { recurrenceIdICALString } from './icalTypeMapping'

/** Existing event caches predate the modeled property. Recover only the exact
 * cached resource version and exact component; never inherit a sibling's
 * meeting link or perform a network request during a local edit. */
export async function getEventConferenceProperties(
  event: CalendarEvent
): Promise<string[] | undefined> {
  if (event.type === 'task' || event.type === 'journal') return undefined
  if (event.conferenceProperties !== undefined) return event.conferenceProperties
  if (!event.resourceHref || !event.etag) return undefined
  try {
    const raw = await getRawIcs(event.resourceHref)
    if (raw?.ics && raw.etag === event.etag) {
      return conferencePropertiesFromResource(raw.ics, event, recurrenceIdICALString(event))
    }
  } catch {
    // Cache may be unavailable, but the original server resource is still
    // preserved by the normal conditional iCalendar patch path.
  }
  return undefined
}
