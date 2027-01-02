import ICAL from 'ical.js'
import {
  addReferencedTimezones,
  ensureZoneRegistered,
  preloadTimezones,
} from '@/lib/timezoneRegistry'
import type { CalendarEvent } from '@/types'
import { SETTINGS_EVENT_UID_PREFIX } from '@/lib/settingsSync'
import {
  icalEventToCalendarEvent,
  icalVtodoToCalendarEvent,
  icalVjournalToCalendarEvent,
  calendarEventToIcalComponent,
  calendarEventToIcalVtodo,
  calendarEventToIcalVjournal,
} from './icalTypeMapping'

/**
 * Normalizes raw .ics text before handing it to `ICAL.parse`.
 *
 * - Strips a leading UTF-8 BOM (U+FEFF). Some exporters (notably some
 *   Windows/Outlook flows) prepend one; ical.js's line parser treats it as
 *   part of the first content line, which corrupts the `BEGIN:VCALENDAR`
 *   match and silently yields zero parsed items rather than an error.
 * - Normalizes all line endings to CRLF, since RFC 5545 §3.1 mandates CRLF
 *   and some files arrive with bare LF or a mix of both.
 */
export function normalizeICalText(iCalData: string): string {
  return iCalData.replace(/^\uFEFF/, '').replace(/\r\n|\r|\n/g, '\r\n')
}

/**
 * Parses raw .ics text into one or more top-level `ICAL.Component` documents.
 *
 * `ICAL.parse` returns a single jCal document (`[name, props, comps]`) for
 * ordinary input, but when the text contains multiple concatenated
 * `BEGIN:VCALENDAR…END:VCALENDAR` blocks (some exporters and mail clients
 * produce these), it returns an ARRAY of jCal documents instead — the
 * top-level `root.length == 1 ? root[0] : root` branch in ical.js. Passing
 * that array straight to `new ICAL.Component()` misinterprets it as a single
 * malformed document. Detect the shape and build one `Component` per
 * document instead.
 */
function parseICalComponents(iCalData: string): ICAL.Component[] {
  const jCal = ICAL.parse(normalizeICalText(iCalData)) as unknown

  // A single jCal document is `[name: string, props: [], comps: []]` — its
  // first element is a string. An array-of-documents has jCal documents (each
  // themselves arrays) as its elements, so the first element is not a string.
  const isMultiDocument = Array.isArray(jCal) && jCal.length > 0 && !(typeof jCal[0] === 'string')

  const documents = isMultiDocument ? (jCal as unknown[]) : [jCal]
  return documents.map((doc) => new ICAL.Component(doc as string | unknown[]))
}

/**
 * Compare the full iCalendar resources, not just fields mapped to CalendarEvent.
 * Yandex regenerates DTSTAMP and reorders properties on successive reads.
 * Keep each override and alarm together, including fields Calino doesn't edit.
 */
export function sameReviewedCalendarData(before: string, after: string): boolean {
  function componentKey(component: ICAL.Component): string {
    const properties = component
      .getAllProperties()
      .map((property) => property.toICALString().replace(/^DTSTAMP:\d{8}T\d{6}Z$/, 'DTSTAMP'))
      .sort()
    const children = component.getAllSubcomponents().map(componentKey).sort()
    return [`BEGIN:${component.name}`, ...properties, ...children, `END:${component.name}`].join(
      '\r\n'
    )
  }
  const keys = (data: string) => parseICalComponents(data).map(componentKey).sort()
  const a = keys(before)
  const b = keys(after)
  return a.length === b.length && a.every((key, index) => key === b[index])
}

function registerTimezones(comp: ICAL.Component): void {
  const vtimezones = comp.getAllSubcomponents('vtimezone')
  for (const vtz of vtimezones) {
    try {
      const tz = new ICAL.Timezone(vtz)
      ICAL.TimezoneService.register(tz)
    } catch {
      // Fall back to UTC for unknown timezones
    }
  }
}

function parseComponentsForData(iCalData: string): ICAL.Component[] {
  if (!iCalData || !iCalData.trim()) return []
  return parseICalComponents(iCalData)
}

function collectReferencedTimezones(comp: ICAL.Component, timezoneIds: Set<string>): void {
  // The TZID property belonging to a VTIMEZONE is a definition, not a request
  // for package data. Registering those definitions before preloading keeps a
  // server-provided VTIMEZONE authoritative.
  if (comp.name !== 'vtimezone') {
    for (const prop of comp.getAllProperties()) {
      const tzid = prop.getParameter('tzid')
      if (typeof tzid === 'string' && tzid.trim()) timezoneIds.add(tzid.trim())
    }
  }
  for (const child of comp.getAllSubcomponents()) {
    collectReferencedTimezones(child, timezoneIds)
  }
}

function prepareComponentsForAsyncParsing(comps: ICAL.Component[]): Set<string> {
  const timezoneIds = new Set<string>()
  for (const comp of comps) {
    registerTimezones(comp)
    collectReferencedTimezones(comp, timezoneIds)
  }
  return timezoneIds
}

type ComponentKind = 'event' | 'task' | 'journal'

/**
 * A RECURRENCE-ID override with no `X-APPLE-SORT-ORDER` of its own sorts where
 * its master does. Master and overrides share a UID and live in one CalDAV
 * resource, so the master is always among the tasks parsed alongside it.
 */
function inheritMasterSortOrder(tasks: CalendarEvent[]): void {
  const masterOrder = new Map<string, number>()
  for (const task of tasks) {
    if (!task.recurrenceId && task.uid && task.sortOrder !== undefined) {
      masterOrder.set(task.uid, task.sortOrder)
    }
  }
  if (masterOrder.size === 0) return
  for (const task of tasks) {
    if (task.recurrenceId && task.sortOrder === undefined && task.uid) {
      task.sortOrder = masterOrder.get(task.uid)
    }
  }
}

function parseEventsFromComponents(
  comps: ICAL.Component[],
  calendarId: string,
  only?: ComponentKind
): {
  events: CalendarEvent[]
  tasks: CalendarEvent[]
  journals: CalendarEvent[]
  hadComponentParseFailures: boolean
} {
  const events: CalendarEvent[] = []
  const tasks: CalendarEvent[] = []
  const journals: CalendarEvent[] = []
  let hadComponentParseFailures = false

  for (const comp of comps) {
    registerTimezones(comp)
    const prodid = comp.getFirstPropertyValue('prodid') as string | undefined

    if (!only || only === 'event')
      for (const vevent of comp.getAllSubcomponents('vevent')) {
        try {
          events.push(icalEventToCalendarEvent(vevent, calendarId))
        } catch (e) {
          hadComponentParseFailures = true
          console.error('Failed to parse vevent:', e)
        }
      }

    if (!only || only === 'task') {
      const resourceTasks: CalendarEvent[] = []
      for (const vtodo of comp.getAllSubcomponents('vtodo')) {
        try {
          const task = icalVtodoToCalendarEvent(vtodo, calendarId)
          // Only tasks carry the writing client's PRODID: it is read solely by
          // the rolling-completion prompt, and every stamped event is persisted.
          if (prodid) task.clientProdid = prodid
          resourceTasks.push(task)
        } catch (e) {
          hadComponentParseFailures = true
          console.error('Failed to parse vtodo:', e)
        }
      }
      inheritMasterSortOrder(resourceTasks)
      tasks.push(...resourceTasks)
    }

    if (!only || only === 'journal')
      for (const vjournal of comp.getAllSubcomponents('vjournal')) {
        try {
          journals.push(icalVjournalToCalendarEvent(vjournal, calendarId))
        } catch (e) {
          hadComponentParseFailures = true
          console.error('Failed to parse vjournal:', e)
        }
      }
  }

  return { events, tasks, journals, hadComponentParseFailures }
}

export interface ParsedICALDataResult {
  events: CalendarEvent[]
  /**
   * True when the resource could not be fully interpreted. This includes an
   * invalid/empty document and a document where one component was dropped by
   * the type mapper. A valid document with only unsupported components, or
   * only Calino's filtered settings event, is not a failure.
   */
  hadParseFailures: boolean
}

function userEventsFromParsed(
  parsed: ReturnType<typeof parseEventsFromComponents>
): CalendarEvent[] {
  const all = [...parsed.events, ...parsed.tasks, ...parsed.journals]
  return all.filter((event) => !event.id.startsWith(SETTINGS_EVENT_UID_PREFIX))
}

function parseICALDataComponents(
  iCalData: string
): { components: ICAL.Component[]; hadParseFailures: boolean } {
  if (!iCalData || !iCalData.trim()) {
    return { components: [], hadParseFailures: true }
  }

  try {
    const components = parseComponentsForData(iCalData)
    // ICAL.parse is intentionally permissive for some non-iCalendar text.
    // A top-level component other than VCALENDAR is not a trustworthy
    // collection resource, even if it happens to contain a mappable child.
    const hadParseFailures =
      components.length === 0 || components.some((component) => component.name !== 'vcalendar')
    return { components, hadParseFailures }
  } catch (e) {
    console.error('ICAL.parse failed:', e)
    return { components: [], hadParseFailures: true }
  }
}

export function parseICALEvent(iCalData: string, calendarId: string): CalendarEvent[] {
  const { components } = parseICALDataComponents(iCalData)
  return parseEventsFromComponents(components, calendarId, 'event').events
}

export function parseICALTask(iCalData: string, calendarId: string): CalendarEvent[] {
  const { components } = parseICALDataComponents(iCalData)
  return parseEventsFromComponents(components, calendarId, 'task').tasks
}

export function parseICALData(iCalData: string, calendarId: string): CalendarEvent[] {
  const { events } = parseICALDataWithStatus(iCalData, calendarId)
  return events
}

function parseICALDataWithStatus(iCalData: string, calendarId: string): ParsedICALDataResult {
  const { components, hadParseFailures: invalidDocument } = parseICALDataComponents(iCalData)
  if (invalidDocument) return { events: [], hadParseFailures: true }

  try {
    const parsed = parseEventsFromComponents(components, calendarId)
    return {
      events: userEventsFromParsed(parsed),
      hadParseFailures: parsed.hadComponentParseFailures,
    }
  } catch (e) {
    console.error('ICAL component parse failed:', e)
    return { events: [], hadParseFailures: true }
  }
}

/**
 * Async counterpart for network/import callers. The document is parsed once,
 * source VTIMEZONEs are registered, referenced packaged zones are loaded, and
 * only then are the components mapped. Unknown zones retain ical.js's normal
 * fallback behavior because timezone preloading is best effort.
 */
export async function parseICALDataAsyncWithStatus(
  iCalData: string,
  calendarId: string
): Promise<ParsedICALDataResult> {
  const { components, hadParseFailures: invalidDocument } = parseICALDataComponents(iCalData)
  if (invalidDocument) return { events: [], hadParseFailures: true }

  try {
    await preloadTimezones(prepareComponentsForAsyncParsing(components))
    const parsed = parseEventsFromComponents(components, calendarId)
    return {
      events: userEventsFromParsed(parsed),
      hadParseFailures: parsed.hadComponentParseFailures,
    }
  } catch (e) {
    console.error('ICAL component parse failed:', e)
    return { events: [], hadParseFailures: true }
  }
}

export async function parseICALDataAsync(
  iCalData: string,
  calendarId: string
): Promise<CalendarEvent[]> {
  return (await parseICALDataAsyncWithStatus(iCalData, calendarId)).events
}

/**
 * RFC 5545 §3.1 — every physical line of an iCalendar object MUST be
 * ≤75 octets (the spec says SHOULD, but servers and other clients
 * reject content that exceeds it). ical.js v2.2.1's toString() has
 * an upstream foldline bug that sometimes emits a 76-octet line for
 * long single-line content (e.g. a 1000-char DESCRIPTION). This
 * helper re-folds any line that exceeds 75 octets. Continuation
 * lines are prefixed with a single space per §3.1.
 *
 * Octets are measured in UTF-8, but §3.1 also forbids splitting a
 * multi-octet character across a fold. We therefore walk the line by
 * Unicode code point and break to a new folded line whenever adding
 * the next character would exceed the current line's octet budget —
 * so a split never lands inside a multi-byte char (no U+FFFD
 * corruption of emoji/accented text near the boundary). A single code
 * point is at most 4 octets, well under the 74-octet continuation
 * budget, so every character always fits on a fresh line.
 */
export function foldICalLines(s: string): string {
  const lines = s.split('\r\n')
  const folded: string[] = []
  const encoder = new TextEncoder()
  for (const line of lines) {
    if (encoder.encode(line).length <= 75) {
      folded.push(line)
      continue
    }
    // First line: 75 octets of content (no leading space).
    // Continuation lines: 1 leading space + up to 74 octets of content
    // = ≤75 octets per line, per RFC 5545 §3.1.
    let current = ''
    let currentOctets = 0
    let first = true
    let budget = 75
    for (const char of line) {
      const charOctets = encoder.encode(char).length
      if (currentOctets + charOctets > budget) {
        folded.push(first ? current : ' ' + current)
        first = false
        budget = 74
        current = ''
        currentOctets = 0
      }
      current += char
      currentOctets += charOctets
    }
    folded.push(first ? current : ' ' + current)
  }
  return folded.join('\r\n')
}

export function eventToICAL(event: CalendarEvent): string {
  return eventsToICAL([event])
}

export function eventsToICAL(events: CalendarEvent[]): string {
  const comp = new ICAL.Component('vcalendar')
  comp.updatePropertyWithValue('version', '2.0')
  comp.updatePropertyWithValue('prodid', '-//Calino//EN')
  comp.updatePropertyWithValue('calscale', 'GREGORIAN')

  for (const event of events) {
    comp.addSubcomponent(
      event.type === 'task'
        ? calendarEventToIcalVtodo(event)
        : event.type === 'journal'
          ? calendarEventToIcalVjournal(event)
          : calendarEventToIcalComponent(event)
    )
  }

  // Phase 2 (C4) — emit a VTIMEZONE for every referenced TZID. updateTimezones
  // only copies zones already registered in TimezoneService, so register them
  // first (lazy, cached). The patch path (icalPatch) deliberately never calls
  // this: origin VTIMEZONEs must survive untouched there.
  for (const event of events) {
    if (event.timezone) ensureZoneRegistered(event.timezone)
  }
  addReferencedTimezones(comp)

  return foldICalLines(comp.toString())
}

export function taskToICAL(task: CalendarEvent): string {
  const comp = new ICAL.Component('vcalendar')
  comp.updatePropertyWithValue('version', '2.0')
  comp.updatePropertyWithValue('prodid', '-//Calino//EN')
  comp.updatePropertyWithValue('calscale', 'GREGORIAN')

  const vtodo = calendarEventToIcalVtodo(task)
  comp.addSubcomponent(vtodo)

  // Phase 2 (C4) — see eventsToICAL.
  if (task.timezone) ensureZoneRegistered(task.timezone)
  addReferencedTimezones(comp)

  return foldICalLines(comp.toString())
}

export function parseICALJournal(iCalData: string, calendarId: string): CalendarEvent[] {
  if (!iCalData || !iCalData.trim()) {
    return []
  }

  let comps: ICAL.Component[]
  try {
    comps = parseComponentsForData(iCalData)
  } catch (e) {
    console.error('ICAL.parse failed for journals:', e)
    return []
  }

  return parseEventsFromComponents(comps, calendarId, 'journal').journals
}

export function journalToICAL(entry: CalendarEvent): string {
  const comp = new ICAL.Component('vcalendar')
  comp.updatePropertyWithValue('version', '2.0')
  comp.updatePropertyWithValue('prodid', '-//Calino//EN')
  comp.updatePropertyWithValue('calscale', 'GREGORIAN')

  const vjournal = calendarEventToIcalVjournal(entry)
  comp.addSubcomponent(vjournal)

  // Phase 2 (C4) — see eventsToICAL.
  if (entry.timezone) ensureZoneRegistered(entry.timezone)
  addReferencedTimezones(comp)

  return foldICalLines(comp.toString())
}
