// The main webview's side of editing from the mini calendar.
import {
  editNeedsScope,
  editValues,
  type EditTarget,
  type EventEditDraft,
  type Occurrence,
} from '@/features/calendar/lib/eventEdits'
import { findEventById, hasDueTime } from '@/lib/events'
import { isCalendarReadOnly } from '@/store/calendarStore'
import type { CalendarEvent } from '@/types'
import type { EditorValues } from './miniBridge'

export interface Editing {
  id: string
  /** As it was when the editor opened, to tell which fields were changed. */
  occurrence: Occurrence
  seed: EditorValues
  task: boolean
  allDay: boolean
  recurring: boolean
  readOnly: boolean
}

/** `item` is the listed occurrence, `events` the stored events. */
export function openEditor(item: CalendarEvent, events: CalendarEvent[]): Editing | undefined {
  const source = findEventById(events, item.id)
  if (!source) return undefined
  const occurrence = { start: item.start, end: item.end, dueDate: item.dueDate }
  const task = source.type === 'task'
  const from = editValues(source, task ? (item.dueDate ?? item.start) : item.start)
  const to = editValues(source, item.end)
  const timed = task
    ? !!item.dueDate && hasDueTime({ ...source, dueDate: item.dueDate })
    : !source.isAllDay
  return {
    id: item.id,
    occurrence,
    seed: {
      title: source.title,
      location: source.location ?? '',
      description: source.description ?? '',
      date: from.day,
      time: timed ? from.time : '',
      endDate: task ? '' : to.day,
      endTime: task || source.isAllDay ? '' : to.time,
    },
    task,
    allDay: !!source.isAllDay,
    recurring: editNeedsScope(source, item.id),
    readOnly: isCalendarReadOnly(source.calendarId),
  }
}

/** The stored event and occurrence to write to, read fresh at save time. */
export function editTarget(editing: Editing, events: CalendarEvent[]): EditTarget | undefined {
  const event = findEventById(events, editing.id)
  if (!event) return undefined
  return {
    event,
    clickedEventId: editing.id,
    // A sync may have changed a single event while the editor was open.
    occurrence: editing.recurring
      ? editing.occurrence
      : { start: event.start, end: event.end, dueDate: event.dueDate },
  }
}

/** Only what was changed, so untouched fields keep their stored values. */
export function editDraft(
  { seed }: Editing,
  values: EditorValues,
  event: CalendarEvent
): EventEditDraft {
  const changed = (key: keyof EditorValues): string | undefined =>
    values[key] !== seed[key] ? values[key] : undefined
  return {
    title: changed('title')?.trim() || event.title,
    location: changed('location') ?? event.location ?? '',
    description: changed('description') ?? event.description ?? '',
    date: changed('date'),
    time: changed('time'),
    endDate: changed('endDate'),
    endTime: changed('endTime'),
    timeTouched: values.time !== seed.time || values.endTime !== seed.endTime,
  }
}
