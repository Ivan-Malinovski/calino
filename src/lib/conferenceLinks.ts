import ICAL from 'ical.js'
import type { CalendarEvent } from '@/types'
import { locationWebUrl } from './mapProvider'

const names = ['conference', 'x-google-conference'] as const

/** Preserve even non-web conference values and parameters (e.g. dial-in).
 * Display policy is separate from preservation; a save is not an edit of these fields. */
export function readConferenceProperties(component: ICAL.Component): string[] | undefined {
  const lines = component
    .getAllProperties()
    .filter((p) => names.some((n) => n === p.name))
    .map((p) => p.toICALString())
  return lines.length ? lines : undefined
}

function parseConferenceProperty(line: string): ICAL.Property | undefined {
  // Only single, complete property lines may be restored from the cache.
  if (typeof line !== 'string' || /[\r\n]/.test(line)) return undefined
  try {
    const prop = ICAL.Property.fromString(line)
    if (names.some((name) => name === prop.name)) return prop
  } catch {
    // Ignore a malformed cached line, not the entire event.
  }
  return undefined
}

/** Fresh serialization/created overrides need the cached metadata. In patch
 * mode the original server component is authoritative and is left alone. */
export function restoreConferenceProperties(component: ICAL.Component, lines?: string[]): void {
  for (const line of lines ?? []) {
    const prop = parseConferenceProperty(line)
    if (prop) component.addProperty(prop)
  }
}

export function meetingLink(lines?: string[]): { url: string; label?: string } | undefined {
  const props = (lines ?? []).map(parseConferenceProperty).filter((p) => p !== undefined)
  for (const name of names) {
    for (const prop of props) {
      if (prop.name !== name) continue
      const value = prop.getFirstValue()
      const url = typeof value === 'string' ? locationWebUrl(value) : undefined
      if (!url) continue
      const rawLabel = prop.getParameter('label')
      // Plain text only; avoid invisible or directional control characters.
      const label =
        typeof rawLabel === 'string'
          ? Array.from(rawLabel, (char) => {
              const n = char.charCodeAt(0)
              return n < 32 ||
                n === 127 ||
                (n >= 0x202a && n <= 0x202e) ||
                (n >= 0x2066 && n <= 0x2069)
                ? ' '
                : char
            })
              .join('')
              .trim()
          : undefined
      return { url, label: label || undefined }
    }
  }
  return undefined
}

/** Older cached events predate the modeled field. Use the exact matching
 * raw resource/component (never another occurrence's meeting details). */
export function conferencePropertiesFromResource(
  ics: string,
  event: Pick<CalendarEvent, 'uid' | 'id' | 'recurrenceId' | 'recurrenceMasterId'>,
  recurrenceKey: string
): string[] | undefined {
  try {
    const root = new ICAL.Component(ICAL.parse(ics))
    const uid = event.uid || event.recurrenceMasterId || event.id
    const comp = root
      .getAllSubcomponents('vevent')
      .find(
        (c) =>
          c.getFirstPropertyValue('uid') === uid &&
          (c.getFirstProperty('recurrence-id')?.toICALString() ?? '') === recurrenceKey
      )
    return comp ? readConferenceProperties(comp) : undefined
  } catch {
    return undefined
  }
}
