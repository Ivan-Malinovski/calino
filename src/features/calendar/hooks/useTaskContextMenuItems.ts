import { completionFeedback } from '../lib/taskFeedback'
import { taskStatusPatch } from '@/lib/taskStatus'
import { useCallback } from 'react'
import { completeTaskAndSync } from '@/lib/taskCompletion'
import type { ContextMenuItem } from '@/components/common/ContextMenu'
import { useCalendarStore, isCalendarReadOnly } from '@/store/calendarStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { safeCalDAVUpdate } from '@/lib/caldavHelpers'
import { deleteEventWithUndo } from '@/lib/deleteWithUndo'
import { hapticIfEnabled } from '@/lib/haptics'
import { showToast } from '@/lib/toast'
import i18n from '@/lib/i18n'
import {
  taskMoveLabel,
  buildTaskMovePatch,
  describeTaskMove,
  taskMoveTargets,
} from '@/lib/taskScheduling'
import type { CalendarEvent } from '@/types'
import { isReorderable, planStep, useTaskReorder } from './useTaskReorder'

/**
 * A task row as the three surfaces know it. `occurrenceStart` is TodoView's
 * marker for the collapsed row standing in for a recurring series (see
 * TodoView's TaskWithColor); the other surfaces leave it undefined.
 */
export type TaskMenuTarget = CalendarEvent & { occurrenceStart?: string }

interface Options {
  /** Opens the task for editing. Omitted → no Edit item. */
  onEdit?: () => void
  /**
   * EventCard keeps its own Delete because it also drives the recurring
   * this/all dialog; the other surfaces take the plain undo-toast delete here.
   */
  includeDelete?: boolean
  /** Run after any action fires — used to dismiss the surface's own popover. */
  onAfterAction?: () => void
}

/**
 * The shared task actions behind every task context menu: reschedule, tick
 * off, delete. One implementation so the tasks list, the sidebar mini list
 * and the calendar's task pills can't drift apart.
 */
export function useTaskContextMenuItems(
  /**
   * Null when no row is targeted — TodoView calls this once at the top level
   * to reuse `toggleComplete` for its checkbox, long before (and after) any
   * menu is open.
   */
  task: TaskMenuTarget | null,
  { onEdit, includeDelete = true, onAfterAction }: Options = {}
): { items: ContextMenuItem[]; toggleComplete: (target: TaskMenuTarget | undefined, control: Element) => Promise<void> } {
  const updateEvent = useCalendarStore((s) => s.updateEvent)
  const addEvent = useCalendarStore((s) => s.addEvent)
  const deleteEvent = useCalendarStore((s) => s.deleteEvent)
  const completeTask = useCalendarStore((s) => s.completeTask)
  const completeTaskOccurrence = useCalendarStore((s) => s.completeTaskOccurrence)
  const completeTaskOccurrenceRolling = useCalendarStore((s) => s.completeTaskOccurrenceRolling)
  const getCalendar = useCalendarStore((s) => s.getCalendar)
  const {
    updateEvent: updateCalDAVEvent,
    createEvent: createCalDAVEvent,
    deleteEvent: deleteCalDAVEvent,
    saveRecurrenceOverride,
    saveRollingTaskCompletion,
  } = useCalDAV()
  const { moveStep } = useTaskReorder()

  const readOnly = task ? isCalendarReadOnly(task.calendarId) : true

  /**
   * The completion path TodoView has always used, lifted here verbatim so the
   * checkbox and the menu item stay one behaviour. R2.7 — a recurring row
   * completes ONE occurrence via a detached override; the master's RRULE is
   * left alone so the series carries on.
   */
  const toggleComplete = useCallback(
    async (override: TaskMenuTarget | undefined, control: Element): Promise<void> => {
      const subject = override ?? task
      if (!subject || isCalendarReadOnly(subject.calendarId)) return

      try {
        await completeTaskAndSync(subject, !subject.completed, {
          onCompleted: completionFeedback(control),
          completeTask,
          completeTaskOccurrence,
          updateCalDAVEvent,
          saveRecurrenceOverride,
          completeTaskOccurrenceRolling,
          saveRollingTaskCompletion,
          getCalendar,
        })
      } catch {
        // error handled by useCalDAV
      }
    },
    [
      task,
      completeTask,
      completeTaskOccurrence,
      completeTaskOccurrenceRolling,
      getCalendar,
      saveRecurrenceOverride,
      saveRollingTaskCompletion,
      updateCalDAVEvent,
    ]
  )

  const items: ContextMenuItem[] = []
  if (!task) return { items, toggleComplete }

  if (onEdit) {
    items.push({
      label: i18n.t('common:actions.edit'),
      onClick: () => {
        onEdit()
        onAfterAction?.()
      },
    })
  }

  // Every remaining action writes to the calendar — on a read-only
  // subscription that would be wiped on the next refresh, so they are hidden
  // rather than offered and then quietly undone.
  if (readOnly) return { items, toggleComplete }

  for (const target of taskMoveTargets(task)) {
    items.push({
      label: taskMoveLabel(target),
      onClick: () => {
        const patch = buildTaskMovePatch(task, target)
        updateEvent(task.id, patch)
        hapticIfEnabled('light')
        showToast(describeTaskMove(target, patch.dueDate ?? task.start))
        void safeCalDAVUpdate(updateCalDAVEvent, task.calendarId, task, patch)
        onAfterAction?.()
      },
    })
  }

  // Offered only where the step exists: an untimed open task with a neighbour
  // above (or below) it in its day's list.
  if (isReorderable(task)) {
    const steps = [
      [-1, 'moveUp'],
      [1, 'moveDown'],
    ] as const
    for (const [direction, key] of steps) {
      if (!planStep(task, direction)) continue
      items.push({
        label: i18n.t(`calendar:ui.task.${key}`),
        dataComponent: `task-menu-${key === 'moveUp' ? 'move-up' : 'move-down'}`,
        onClick: () => {
          void moveStep(task, direction)
          onAfterAction?.()
        },
      })
    }
  }

  const cancelled = task.taskStatus === 'CANCELLED'
  const occurrence =
    task.occurrenceStart ?? task.recurrenceId ?? (task.occurrenceMasterId ? task.start : undefined)
  const masterId = task.occurrenceMasterId || task.recurrenceMasterId || task.id

  const cancel = async (single: boolean) => {
    onAfterAction?.()
    const patch = taskStatusPatch('CANCELLED')
    if (single && task.recurrenceId) {
      updateEvent(task.id, patch)
      await safeCalDAVUpdate(updateCalDAVEvent, task.calendarId, task, patch)
      return
    }
    if (single && occurrence) {
      // Materialize the slot without triggering rolling completion or its prompt.
      const plan = completeTaskOccurrence(masterId, occurrence, true)
      if (plan?.override)
        await saveRecurrenceOverride(task.calendarId, plan.master, { ...plan.override, ...patch })
      return
    }
    const master = useCalendarStore.getState().events.find((e) => e.id === masterId)
    if (!master) return
    updateEvent(master.id, patch)
    await safeCalDAVUpdate(updateCalDAVEvent, master.calendarId, master, patch)
  }
  if (!cancelled) {
    if (occurrence && getCalendar(task.calendarId)?.taskCompletionMode !== 'rolling')
      items.push({
        label: i18n.t('calendar:ui.task.cancelOccurrence'),
        onClick: () =>
          void cancel(true).catch(() => showToast(i18n.t('errors:sync.genericSyncRetry'))),
      })
    items.push({
      label:
        occurrence || task.recurrence || task.rruleString
          ? i18n.t('calendar:ui.task.cancelSeries')
          : i18n.t('calendar:ui.task.cancelTask'),
      onClick: () => void cancel(false),
    })
  }
  items.push({
    label: cancelled
      ? i18n.t('calendar:ui.task.reopen')
      : task.completed
        ? i18n.t('calendar:ui.task.markNotDone')
        : i18n.t('calendar:ui.task.markDone'),
    onClick: (button) => {
      if (cancelled || task.completed) hapticIfEnabled('light')
      void toggleComplete(undefined, button)
      onAfterAction?.()
    },
  })

  if (includeDelete) {
    items.push({
      label: i18n.t('common:actions.delete'),
      danger: true,
      onClick: () => {
        deleteEventWithUndo({
          event: task,
          deleteEvent,
          addEvent,
          createCalDAVEvent,
          deleteCalDAVEvent,
        })
        onAfterAction?.()
      },
    })
  }

  return { items, toggleComplete }
}
