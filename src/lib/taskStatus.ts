import type { CalendarEvent } from '@/types'

export type TaskStatus = NonNullable<CalendarEvent['taskStatus']>
type TaskState = Pick<CalendarEvent, 'completed' | 'taskStatus' | 'completedAt' | 'percentComplete'>

export function statusOf(task: TaskState): TaskStatus {
  return task.taskStatus ?? (task.completed ? 'COMPLETED' : 'NEEDS-ACTION')
}

export function isClosed(task: TaskState): boolean {
  const status = statusOf(task)
  return status === 'CANCELLED' || status === 'COMPLETED'
}

export function taskStatusPatch(taskStatus: TaskStatus, previous?: TaskState): TaskState {
  const completed = taskStatus === 'COMPLETED'
  return {
    taskStatus,
    completed,
    completedAt: completed ? (previous?.completedAt ?? new Date().toISOString()) : undefined,
    percentComplete: completed
      ? 100
      : taskStatus === 'IN-PROCESS'
        ? Math.min(previous?.percentComplete ?? 0, 99)
        : undefined,
  }
}

/** A cancelled series owns its exceptions until it is reopened. */
export function visibleTaskRecords(events: CalendarEvent[]): CalendarEvent[] {
  const hidden = new Set<string>()
  for (const e of events) {
    if (e.type === 'task' && !e.recurrenceId && e.taskStatus === 'CANCELLED') {
      hidden.add(e.calendarId + '/' + e.id)
      if (e.uid) hidden.add(e.calendarId + '/' + e.uid)
    }
  }
  return events.filter(
    (e) =>
      !e.recurrenceId ||
      e.type !== 'task' ||
      !hidden.has(e.calendarId + '/' + (e.recurrenceMasterId || e.uid))
  )
}
