/**
 * Editing an event's basics: title, date and time, location and description.
 * Shared by the event preview popup and the desktop mini calendar.
 */
import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import { safeCalDAVUpdate } from '@/lib/caldavHelpers'
import {
  addDays,
  formatInZone,
  isInstantString,
  parseWallClock,
  toEventInstant,
} from '@/lib/datetime'
import { extractOriginalEventId, hasDueTime } from '@/lib/events'
import { formatHome, homeTimezone, parseHomeWall } from '@/lib/homeTimezone'
import i18n from '@/lib/i18n'
import { buildMasterTruncation } from '@/lib/recurrenceSplit'
import { createUuid } from '@/lib/uuid'
import { useCalendarStore } from '@/store/calendarStore'
import {
  eventPlaceIdentity,
  useLocationSettingsStore,
  type EventPlace,
} from '@/store/locationSettingsStore'
import type { Place } from './onlineLocations'
import type { CalendarEvent, RecurrenceEditMode } from '@/types'

export interface EventEditDraft {
  title: string
  location: string
  description: string
  /** Home-zone values. Undefined means the field was not touched. */
  date?: string
  endDate?: string
  time?: string
  endTime?: string
  /** A time field was changed, which gives an all-day event a time. */
  timeTouched?: boolean
}

/** The stored strings of the occurrence being edited. */
export interface Occurrence {
  start: string
  end: string
  dueDate?: string
}

export interface EditTarget {
  /** The stored event: the series master for a generated occurrence. */
  event: CalendarEvent
  /** The id that was clicked, `masterId-<occurrence>` for a generated one. */
  clickedEventId: string
  occurrence: Occurrence
}

export interface EditWriters {
  saveRecurrenceOverride: (
    calendarId: string,
    master: CalendarEvent,
    override: CalendarEvent
  ) => Promise<void>
  updateCalDAVEvent: (calendarId: string, event: CalendarEvent) => Promise<void>
  createCalDAVEvent: (calendarId: string, event: CalendarEvent) => Promise<void>
}

export interface EditResult {
  /** Set when nothing was saved. */
  error?: string
  /** Saved locally, but the server write failed and is left to the sync queue. */
  unsynced?: boolean
}

/** A stored value as the day and clock time the edit fields show. */
export function editValues(event: CalendarEvent, iso: string): { day: string; time: string } {
  // All-day and date-only values are floating: no zone conversion.
  if (event.isAllDay || !iso.includes('T')) {
    const date = parseISO(iso)
    return { day: format(date, 'yyyy-MM-dd'), time: format(date, 'HH:mm') }
  }
  const instant = toEventInstant(iso, event.timezone)
  return { day: formatHome(instant, 'yyyy-MM-dd'), time: formatHome(instant, 'HH:mm') }
}

// A Z instant, which the store re-frames into the event's own zone.
const storedInstant = (day: string, time: string): string =>
  parseHomeWall(`${day}T${time}:00`).toISOString()

/** The store patch for a draft, or null when it would end before it starts. */
export function buildEventUpdates(
  event: CalendarEvent,
  occurrence: Occurrence,
  draft: EventEditDraft
): Partial<CalendarEvent> | null {
  const updates: Partial<CalendarEvent> = {
    title: draft.title,
    location: draft.location || undefined,
    description: draft.description || undefined,
  }

  if (event.type === 'task') {
    if (draft.date === undefined && draft.time === undefined) return updates
    // Keep the task's own time unless the time itself was edited, so changing
    // only the date does not turn it into an all-day task. An empty time does.
    const due = occurrence.dueDate
    const existingTime =
      due && hasDueTime({ ...event, dueDate: due }) ? editValues(event, due).time : ''
    const dueTime = draft.time ?? existingTime
    const oldDueDay = editValues(event, due ?? occurrence.start).day
    const dueDay = draft.date || oldDueDay

    // A task that starts days before it is due keeps that span. Tasks with a
    // start date cannot repeat, so only a single task has one.
    const recurring = !!(event.recurrence || event.rruleString || event.recurrenceId)
    const start = editValues(event, event.start)
    const spans = !recurring && !!event.dueDate && start.day < oldDueDay
    const startDay = spans
      ? addDays(start.day, differenceInCalendarDays(parseISO(dueDay), parseISO(oldDueDay)))
      : dueDay

    // `end` moves with `start`: a task ending before it starts is diverted into
    // the store's broken events and disappears from the calendar.
    if (dueTime) {
      const instant = storedInstant(dueDay, dueTime)
      updates.dueDate = instant
      updates.start = spans ? storedInstant(startDay, start.time) : instant
      updates.end = instant
      updates.isAllDay = false
    } else {
      updates.dueDate = dueDay
      updates.start = `${startDay}T00:00:00`
      updates.end = `${dueDay}T23:59:59`
      updates.isAllDay = true
    }
    return updates
  }

  // Only write start and end when a date or time was edited. Otherwise an "All
  // events" title edit would carry this occurrence's date into the series.
  if (
    draft.date === undefined &&
    draft.time === undefined &&
    draft.endDate === undefined &&
    draft.endTime === undefined
  )
    return updates

  // Giving an all-day event a time makes it a timed event (#190).
  const becomesTimed = !!event.isAllDay && !!draft.timeTouched
  const keepsFloating = !!event.isAllDay && !becomesTimed
  if (becomesTimed) updates.isAllDay = false
  const from = editValues(event, occurrence.start)
  const to = editValues(event, occurrence.end)
  const startDay = draft.date || from.day
  const endDay = draft.endDate || to.day
  const startTime = draft.time || from.time
  const endTime = draft.endTime || to.time
  updates.start = keepsFloating ? `${startDay}T${startTime}:00` : storedInstant(startDay, startTime)
  updates.end = keepsFloating ? `${endDay}T${endTime}:00` : storedInstant(endDay, endTime)

  // An all-day event's end day is inclusive, so one day has end equal to start.
  const inverted = keepsFloating
    ? endDay < startDay
    : new Date(updates.end).getTime() <= new Date(updates.start).getTime()
  return inverted ? null : updates
}

/** Whether saving or deleting must first ask which occurrences are meant. */
export function editNeedsScope(event: CalendarEvent, clickedEventId: string): boolean {
  const originalEventId = extractOriginalEventId(clickedEventId)
  if (event.recurrenceId && originalEventId) return false
  return !!event.recurrence || !!event.rruleString || !!originalEventId
}

/**
 * Apply edits made on one occurrence to the whole series without moving its
 * anchor: the master keeps its own dates and takes the new time of day.
 */
function reanchor(master: CalendarEvent, updates: Partial<CalendarEvent>): Partial<CalendarEvent> {
  const out = { ...updates }
  if (out.start && isInstantString(out.start)) {
    // The time of day is a wall clock in the series' zone. Reusing the UTC time
    // would be an hour off across a daylight saving change.
    const zone = master.timezone ?? homeTimezone()
    const time = formatInZone(new Date(out.start), zone, 'HH:mm:ss')
    const onDayOf = (iso: string): string => {
      const day = master.isAllDay
        ? iso.slice(0, 10)
        : formatInZone(toEventInstant(iso, master.timezone), zone, 'yyyy-MM-dd')
      return parseWallClock(`${day}T${time}`, zone).toISOString()
    }
    const start = onDayOf(master.start)
    if (master.type === 'task') {
      out.end = onDayOf(master.end)
      if (out.dueDate) out.dueDate = onDayOf(master.dueDate ?? master.start)
    } else if (out.end) {
      const length = new Date(out.end).getTime() - new Date(out.start).getTime()
      out.end = new Date(new Date(start).getTime() + length).toISOString()
    }
    out.start = start
    return out
  }

  const dayOf = (iso: string): string => format(parseISO(iso), 'yyyy-MM-dd')
  if (out.start) out.start = `${dayOf(master.start)}T${out.start.split('T')[1]}`
  if (out.end) out.end = `${dayOf(master.end)}T${out.end.split('T')[1]}`
  // A task's DUE is its anchor the same way `start` is.
  if (out.dueDate) {
    const dueDay = master.dueDate?.split('T')[0] ?? dayOf(master.start)
    const time = out.dueDate.split('T')[1]
    out.dueDate = time ? `${dueDay}T${time}` : dueDay
  }
  return out
}

/**
 * Write `updates` to the store and the server. `mode` answers
 * {@link editNeedsScope} and is left out when it returned false.
 */
export async function saveEventEdit(
  { event, clickedEventId, occurrence }: EditTarget,
  updates: Partial<CalendarEvent>,
  mode: RecurrenceEditMode | undefined,
  { saveRecurrenceOverride, updateCalDAVEvent, createCalDAVEvent }: EditWriters,
  selectedPlace?: Place
): Promise<EditResult> {
  const store = useCalendarStore.getState()
  const originalEventId = extractOriginalEventId(clickedEventId)
  const eventId = originalEventId || event.id
  const failedOccurrence = {
    error: i18n.t('calendar:modals.eventPreview.failedToUpdateOccurrence'),
  }
  let unsynced = false
  // Only attach a point to the exact event actually committed by this branch,
  // never to an unrelated master, another occurrence, or a cancelled draft.
  const recordPlace = (expected: CalendarEvent): EventPlace | undefined => {
    const current = useCalendarStore
      .getState()
      .events.find((candidate) => candidate.id === expected.id)
    if (
      !selectedPlace ||
      !current ||
      current.location !== selectedPlace.label ||
      eventPlaceIdentity(current) !== eventPlaceIdentity(expected) ||
      current.title !== expected.title ||
      current.description !== expected.description ||
      (current.isAllDay
        ? current.start !== expected.start || current.end !== expected.end
        : toEventInstant(current.start, current.timezone).getTime() !==
            toEventInstant(expected.start, expected.timezone).getTime() ||
          toEventInstant(current.end, current.timezone).getTime() !==
            toEventInstant(expected.end, expected.timezone).getTime())
    )
      return
    return useLocationSettingsStore.getState().rememberPlace(current, selectedPlace)
  }
  const refreshPlace = (record?: EventPlace): void => {
    if (!record) return
    const current = useCalendarStore
      .getState()
      .events.find((candidate) => candidate.id === record.eventId)
    if (current) useLocationSettingsStore.getState().refreshPlace(record, current)
  }
  const push = async (calendarId: string, changed: CalendarEvent): Promise<void> => {
    try {
      await updateCalDAVEvent(calendarId, changed)
    } catch {
      // Already reported and queued by useCalDAV.
      unsynced = true
    }
  }

  // An occurrence that already has its own override.
  if (event.recurrenceId && originalEventId) {
    const master = store.events.find((e) => e.id === originalEventId)
    if (!master)
      return { error: i18n.t('calendar:modals.eventPreview.masterEventNotFoundThisOccurrence') }
    try {
      await saveRecurrenceOverride(event.calendarId, master, { ...event, ...updates })
    } catch {
      return failedOccurrence
    }
    recordPlace({ ...event, ...updates })
    return {}
  }

  if (!mode) {
    store.updateEvent(eventId, updates)
    const point = recordPlace({ ...event, ...updates, id: eventId })
    await push(event.calendarId, { ...event, ...updates })
    if (!unsynced) refreshPlace(point)
    return { unsynced }
  }

  const master = store.events.find((e) => e.id === eventId)
  const occurrenceStart = originalEventId
    ? clickedEventId.slice(originalEventId.length + 1)
    : event.start
  // Spread the master rather than listing fields: a literal silently dropped
  // `type`, so a recurring task occurrence came back as an event (#96).
  const base = master ?? event
  // A cleared location or description is `undefined` in the patch, which `??`
  // would read as "not edited" and restore.
  const pick = <K extends keyof CalendarEvent>(key: K, from: CalendarEvent): CalendarEvent[K] =>
    key in updates ? (updates[key] as CalendarEvent[K]) : from[key]

  if (mode === 'this') {
    const occurrenceDay = occurrenceStart.split('T')[0]
    const withoutLegacyExdate = (series: CalendarEvent): CalendarEvent => ({
      ...series,
      excludedDates: series.excludedDates?.filter((date) => date.split('T')[0] !== occurrenceDay),
    })
    const existing = store.events.find(
      (e) => e.id === clickedEventId && !e.rruleString && !e.recurrence
    )
    if (existing) {
      if (!master)
        return { error: i18n.t('calendar:modals.eventPreview.masterEventNotFoundSingleOccurrence') }
      try {
        await saveRecurrenceOverride(event.calendarId, withoutLegacyExdate(master), {
          ...existing,
          ...updates,
        })
      } catch {
        return failedOccurrence
      }
      recordPlace({ ...existing, ...updates })
      return {}
    }
    const exception: CalendarEvent = {
      ...base,
      id: clickedEventId,
      uid: master?.uid || master?.id || event.uid || event.id,
      title: updates.title ?? event.title,
      description: pick('description', event),
      location: pick('location', event),
      start: updates.start ?? occurrence.start,
      end: updates.end ?? occurrence.end,
      isAllDay: updates.isAllDay ?? event.isAllDay,
      calendarId: event.calendarId,
      // A detached override carries no rule of its own, and none of the
      // master's EXDATEs.
      recurrence: undefined,
      rruleString: undefined,
      excludedDates: undefined,
      recurrenceId: occurrenceStart,
      recurrenceMasterId: eventId,
      // The master's DUE is the series anchor, not this occurrence's date.
      dueDate: base.type === 'task' ? (updates.dueDate ?? occurrenceStart) : undefined,
      sequence: 0,
    }
    if (master) {
      try {
        await saveRecurrenceOverride(event.calendarId, withoutLegacyExdate(master), exception)
        recordPlace(exception)
      } catch {
        return failedOccurrence
      }
    }
    return {}
  }

  if (mode === 'future' && master && originalEventId) {
    // Split the series: end the master before this occurrence and start a new
    // series here with the edits and the original rule.
    const { excludedDates, recurrence, rruleString } = buildMasterTruncation(
      master,
      occurrenceStart
    )
    store.updateEvent(master.id, { excludedDates, recurrence, rruleString })
    // Wait for the truncation to land first: while it is in flight the two
    // share a `resourceHref`, and one PUT would carry both UIDs (#229).
    unsynced = !(await safeCalDAVUpdate(
      updateCalDAVEvent,
      master.calendarId,
      { ...master, excludedDates, recurrence, rruleString },
      { excludedDates, recurrence, rruleString }
    ))

    const series: CalendarEvent = {
      ...master,
      id: createUuid(),
      // A new series is a new VTODO/VEVENT with its own UID.
      uid: undefined,
      title: updates.title ?? master.title,
      description: pick('description', master),
      location: pick('location', master),
      start: updates.start ?? occurrence.start,
      end: updates.end ?? occurrence.end,
      isAllDay: updates.isAllDay ?? master.isAllDay,
      // The truncation EXDATEs belong to the old master only.
      excludedDates: undefined,
      recurrenceId: undefined,
      recurrenceMasterId: undefined,
      dueDate: master.type === 'task' ? (updates.dueDate ?? occurrenceStart) : undefined,
      sequence: 0,
      // `addEvent` stamps the real time (#112).
      created: undefined,
      lastModified: undefined,
      // Server identity belongs to the master's resource (#229).
      resourceHref: undefined,
      etag: undefined,
      syncStatus: undefined,
    }
    store.addEvent(series)
    const point = recordPlace(series)
    try {
      await createCalDAVEvent(master.calendarId, series)
      refreshPlace(point)
    } catch {
      unsynced = true
    }
    return { unsynced }
  }

  const all = master ? reanchor(master, updates) : updates
  store.updateEvent(eventId, all)
  const series = master ?? event
  const point = recordPlace({ ...series, ...all, id: eventId })
  await push(series.calendarId, { ...series, ...all })
  if (!unsynced) refreshPlace(point)
  return { unsynced }
}
