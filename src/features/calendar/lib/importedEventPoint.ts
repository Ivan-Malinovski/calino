import ICAL from 'ical.js'
import type { CalendarEvent } from '@/types'
import { getRawIcs } from '@/lib/rawIcsStore'
import { validPoint, type Place } from './onlineLocations'

// Only a uniquely identified, up-to-date single VEVENT is eligible. We do
// not guess which recurrence component supplied coordinates or query DAV.
export function canReadImportedPoint(event: CalendarEvent): boolean {
  return !!(
    event.type !== 'task' &&
    event.type !== 'journal' &&
    event.uid &&
    event.calendarId &&
    event.resourceHref &&
    event.etag &&
    !event.recurrence &&
    !event.rruleString &&
    !event.recurrenceId &&
    !event.recurrenceMasterId &&
    !event.occurrenceMasterId &&
    event.syncStatus !== 'pending' &&
    event.syncStatus !== 'failed'
  )
}

export function pointFromRaw(
  event: CalendarEvent,
  raw: { ics: string | null; etag?: string } | undefined
): Place | undefined {
  if (!canReadImportedPoint(event) || !raw?.ics || raw.etag !== event.etag) return
  try {
    const calendar = new ICAL.Component(ICAL.parse(raw.ics))
    const events = calendar.getAllSubcomponents('vevent')
    if (events.length !== 1) return
    const component = events[0]
    if (
      component.getAllProperties('uid').length !== 1 ||
      component.getAllProperties('location').length > 1 ||
      component.getFirstPropertyValue('uid') !== event.uid ||
      component.hasProperty('recurrence-id') ||
      component.hasProperty('rrule') ||
      component.hasProperty('rdate') ||
      component.hasProperty('exrule') ||
      component.getAllProperties('geo').length !== 1
    )
      return
    const label = event.location || ''
    if ((component.getFirstPropertyValue('location') || '') !== label) return
    // ical.js can coerce invalid FLOAT strings (e.g. NaN) into zero. Check
    // the original unfolded lexical value too, failing closed on ambiguity.
    const lines = raw.ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
    const geoLines = lines.filter((line) => /^geo(?:;|:)/i.test(line))
    if (geoLines.length !== 1) return
    const match = /^geo(?:;[^:]+)?:([+-]?\d+(?:\.\d+)?);([+-]?\d+(?:\.\d+)?)$/i.exec(geoLines[0])
    if (!match) return
    const lat = Number(match[1]),
      lon = Number(match[2])
    if (!validPoint(lat, lon)) return
    const value: unknown = component.getFirstPropertyValue('geo')
    if (!Array.isArray(value) || value.length !== 2 || value[0] !== lat || value[1] !== lon) return
    return { label, lat, lon }
  } catch {
    return undefined
  }
}

export async function readImportedPoint(event: CalendarEvent): Promise<Place | undefined> {
  if (!canReadImportedPoint(event) || !event.resourceHref) return
  try {
    return pointFromRaw(event, await getRawIcs(event.resourceHref, event.calendarId))
  } catch {
    return undefined
  }
}
