import { isWriter } from '@/lib/tabSession'
import { editEventHere } from '@/store/calendarStore'
import type { CalendarEvent, TaskOccurrencePlan } from '@/types'
import { safeCalDAVUpdate } from '@/lib/caldavHelpers'
import { offerRollingCompletion } from '@/lib/rollingCompletionPrompt'

interface TaskCompletionDeps {
  /** One local user action, not one notification per cascaded child or server write. */
  onCompleted?: (ids: string[]) => void
  completeTask: (id: string, completed: boolean) => CalendarEvent[]
  completeTaskOccurrence: (
    masterId: string,
    occurrenceStart: string,
    completed: boolean
  ) => TaskOccurrencePlan | null
  updateCalDAVEvent: (calendarId: string, event: CalendarEvent) => Promise<void>
  saveRecurrenceOverride: (
    calendarId: string,
    master: CalendarEvent,
    exception: CalendarEvent | null,
    removedExceptionIds?: string[]
  ) => Promise<void>
  completeTaskOccurrenceRolling: (
    masterId: string,
    occurrenceStart: string
  ) => import('@/types').RollingTaskCompletionPlan | null
  saveRollingTaskCompletion: (
    calendarId: string,
    plan: import('@/types').RollingWritePlan
  ) => Promise<void>
  getCalendar: (id: string) => import('@/types').Calendar | undefined
}

/** Complete one visible task or occurrence and sync every affected record. */
export async function completeTaskAndSync(
  task: CalendarEvent & { occurrenceStart?: string },
  completed: boolean,
  deps: TaskCompletionDeps
): Promise<void> {
  if (!isWriter() && !(await editEventHere(task))) return
  if (task.taskStatus === 'CANCELLED') completed = false
  const occurrenceTarget = task.occurrenceStart
    ? { masterId: task.id, occurrenceStart: task.occurrenceStart }
    : task.occurrenceMasterId
      ? { masterId: task.occurrenceMasterId, occurrenceStart: task.start }
      : task.recurrenceId && task.recurrenceMasterId && task.type === 'task'
        ? { masterId: task.recurrenceMasterId, occurrenceStart: task.recurrenceId }
        : null

  if (occurrenceTarget) {
    const calendar = deps.getCalendar(task.calendarId)
    const mode = calendar?.taskCompletionMode ?? 'override'

    if (completed && mode === 'rolling') {
      const rollingPlan = deps.completeTaskOccurrenceRolling(
        occurrenceTarget.masterId,
        occurrenceTarget.occurrenceStart
      )
      if (rollingPlan?.kind === 'roll' || rollingPlan?.kind === 'final') {
        deps.onCompleted?.([occurrenceTarget.masterId])
        await deps.saveRollingTaskCompletion(task.calendarId, rollingPlan)
        return
      }
      if (rollingPlan?.kind === 'noop') return
    }

    const plan = deps.completeTaskOccurrence(
      occurrenceTarget.masterId,
      occurrenceTarget.occurrenceStart,
      completed
    )
    // Detached VTODOs may be separate resources (e.g. Nextcloud Tasks).
    // Keep an explicit open override there, preserving its own href and edits.
    if (
      task.recurrenceId &&
      task.taskStatus === 'CANCELLED' &&
      (!plan || (task.resourceHref && task.resourceHref !== plan.master.resourceHref))
    ) {
      const [reopened] = deps.completeTask(task.id, false)
      if (reopened)
        await safeCalDAVUpdate(deps.updateCalDAVEvent, reopened.calendarId, reopened, {})
      return
    }
    if (!plan) return
    if (completed) deps.onCompleted?.([occurrenceTarget.masterId])
    // R2.8: completing a repeat is when the override shape is about to bite a
    // list edited by Tasks.org/OpenTasks, so that is when to offer the other one.
    if (completed && mode === 'override') offerRollingCompletion(task)
    await deps.saveRecurrenceOverride(
      plan.master.calendarId,
      plan.master,
      plan.override,
      plan.removedOverrideIds
    )
    return
  }

  const updatedTasks = deps.completeTask(task.id, completed)
  if (completed && updatedTasks.length) deps.onCompleted?.(updatedTasks.map((task) => task.id))
  await Promise.all(
    updatedTasks.map((updatedTask) =>
      safeCalDAVUpdate(deps.updateCalDAVEvent, updatedTask.calendarId, updatedTask, {
        completed: updatedTask.completed,
        taskStatus: updatedTask.taskStatus,
        percentComplete: updatedTask.percentComplete,
        completedAt: updatedTask.completedAt,
      })
    )
  )
}
