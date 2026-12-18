import type { Active, Over } from '@dnd-kit/core'
import { toEventInstant } from '@/lib/datetime'
import { homeMinutes } from '@/lib/homeTimezone'

export const MINUTE_SNAP_INTERVAL = 15

const MINUTES_PER_DAY = 24 * 60
const LAST_SNAP_MINUTE = MINUTES_PER_DAY - MINUTE_SNAP_INTERVAL

/**
 * Which 30-minute half of an hour cell a pointer is over: 0 for the top half,
 * 30 for the bottom. A zero-height cell (keyboard events, unlaid-out DOM)
 * falls back to the top of the hour.
 */
export function halfHourOffset(clientY: number, cellTop: number, cellHeight: number): 0 | 30 {
  if (cellHeight <= 0) return 0
  return clientY >= cellTop + cellHeight / 2 ? 30 : 0
}

/** A timed droppable cell in the week/day grid, e.g. `2026-07-09-09:00`. */
export interface TimeSlot {
  dateKey: string
  /** The cell's own start, i.e. the top of the hour it covers. */
  minuteOfDay: number
}

/** Where a drag would land: used to preview the drop and to perform it. */
export interface DropPreview {
  dateKey: string
  minuteOfDay: number
  durationMinutes: number
}

/**
 * Splits an hour-cell droppable id into its day and hour. Returns null for the
 * all-day header droppables (`allday::yyyy-MM-dd`), which aren't time slots.
 */
export function parseTimeSlotId(droppableId: string): TimeSlot | null {
  if (droppableId.startsWith('allday::')) return null
  const lastDash = droppableId.lastIndexOf('-')
  if (lastDash < 0) return null
  const dateKey = droppableId.substring(0, lastDash)
  const [hours, minutes] = droppableId
    .substring(lastDash + 1)
    .split(':')
    .map(Number)
  if (!dateKey || !Number.isFinite(hours) || !Number.isFinite(minutes)) return null
  return { dateKey, minuteOfDay: hours * 60 + minutes }
}

/**
 * Minute-of-day an event should start at after being dragged `deltaY` pixels
 * down the time grid, snapped to the nearest quarter hour. The snap is
 * absolute, so an event that started at an off-grid time (e.g. 9:07, imported
 * from CalDAV) lands on a clean quarter once it's moved.
 */
export function snapMinuteOfDay(startMinutes: number, deltaY: number, hourHeight: number): number {
  const rawMinutes = startMinutes + (deltaY / hourHeight) * 60
  const snapped = Math.round(rawMinutes / MINUTE_SNAP_INTERVAL) * MINUTE_SNAP_INTERVAL
  return Math.max(0, Math.min(LAST_SNAP_MINUTE, snapped))
}

/**
 * Minute-of-day a timed event's start drags from, in the home zone. TZID
 * events store naive wall clocks in the event zone, so the start must go
 * through toEventInstant: a Copenhagen 10:00 event viewed from London drags
 * from 09:00, not 10:00. The drop preview and drop handlers snap in the home
 * zone, so the metadata they read must be too. All-day events have no time
 * of day — callers keep the all-day guard.
 */
export function timedDragStartMinutes(start: string, timezone?: string): number {
  return homeMinutes(toEventInstant(start, timezone))
}

/**
 * Minute-of-day under the pointer, snapped down to a quarter hour within the
 * hour cell it is over. For drags that start outside the grid (footer pills),
 * where there is no card start time to offset from.
 */
export function pointerMinuteOfDay(
  slotMinuteOfDay: number,
  pointerY: number,
  cellTop: number,
  cellHeight: number
): number {
  const fraction = cellHeight > 0 ? (pointerY - cellTop) / cellHeight : 0
  const within = Math.max(0, Math.min(59, Math.floor(fraction * 60)))
  return slotMinuteOfDay + Math.floor(within / MINUTE_SNAP_INTERVAL) * MINUTE_SNAP_INTERVAL
}

/**
 * Where the dragged card will land, given the cell under the pointer and how
 * far the card has travelled vertically. The cell supplies only the day; the
 * time comes from the drag delta so drops resolve to a quarter hour rather
 * than the whole hour the cell covers.
 *
 * All-day events carry no `startMinutes` (there's no time of day to offset
 * from), so they fall back to the top of the hour cell they're dropped on.
 *
 * Returns null when there's no timed cell under the pointer.
 */
export function computeDropPreview(
  active: Active | null,
  over: Over | null,
  deltaY: number,
  hourHeight: number,
  durationMinutes: number
): DropPreview | null {
  if (!over) return null
  const slot = parseTimeSlotId(String(over.id))
  if (!slot) return null

  const startMinutes = active?.data.current?.startMinutes
  const minuteOfDay =
    typeof startMinutes === 'number'
      ? snapMinuteOfDay(startMinutes, deltaY, hourHeight)
      : slot.minuteOfDay

  return { dateKey: slot.dateKey, minuteOfDay, durationMinutes }
}

/** True when both previews point at the same slot — used to skip re-renders. */
export function isSameDropPreview(a: DropPreview | null, b: DropPreview | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.dateKey === b.dateKey &&
    a.minuteOfDay === b.minuteOfDay &&
    a.durationMinutes === b.durationMinutes
  )
}
