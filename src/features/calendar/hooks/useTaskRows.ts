import { useMemo } from 'react'
import { create } from 'zustand'
import { useCalendarStore } from '@/store/calendarStore'
import type { CalendarEvent } from '@/types'

// Presentation only. Keep the pre-completion task records for grouping and
// ordering, without holding back the actual store, persistence or CalDAV.
type Hold = { before: CalendarEvent; token: symbol }
export const useTaskHolds = create<ReadonlyMap<string, Hold>>(() => new Map())

export function holdTaskRows(before: CalendarEvent[], ids: string[]): () => void {
  const token = Symbol()
  const targets = new Set(ids)
  const next = new Map(useTaskHolds.getState())
  for (const task of before) {
    if (targets.has(task.id) && !task.completed) next.set(task.id, { before: task, token })
  }
  useTaskHolds.setState(next, true)
  return () => {
    const remaining = new Map(useTaskHolds.getState())
    for (const [id, hold] of remaining) if (hold.token === token) remaining.delete(id)
    useTaskHolds.setState(remaining, true)
  }
}

export function useTaskRows() {
  const events = useCalendarStore((s) => s.events)
  const holds = useTaskHolds()
  const rows = useMemo(() => {
    if (!holds.size) return events
    // Don't advance a recurring row to its next date mid-animation. A new
    // detached completion would otherwise suppress the original occurrence.
    return events.flatMap((event) => {
      const hold = holds.get(event.id)
      if (hold) return [hold.before]
      if (event.completed && event.recurrenceMasterId && holds.has(event.recurrenceMasterId)) {
        return []
      }
      return [event]
    })
  }, [events, holds])
  return { rows, holds }
}
