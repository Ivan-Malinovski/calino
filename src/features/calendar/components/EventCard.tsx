import { completionFeedback } from '../lib/taskFeedback'
import { isClosed } from '@/lib/taskStatus'
import { categoryStyleProps } from '@/lib/categoryStylePresentation'
import { useCategoryEventStyle } from '@/hooks/useCategoryEventStyle'
import { CategoryStyleTitle } from '@/components/common/CategoryEventStyle'
import type { JSX } from 'react'
import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { format, parseISO, isSameDay } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { formatEventTime, toEventInstant } from '@/lib/datetime'
import { formatHome, formatMovedInstant, homeTimezone, useHomeTimezone } from '@/lib/homeTimezone'
import { useDraggable } from '@dnd-kit/core'
import { isWriter } from '@/lib/tabSession'
import { editEventHere, useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { ContextMenu } from '@/components/common/ContextMenu'
import { RecurringIcon } from '@/components/common/icons'
import { DeleteDialog } from './DeleteDialog'
import type { CalendarEvent } from '@/types'
import { getEventColorFromSources } from '@/lib/eventColor'
import { isUUID } from '@/lib/uuid'
import { useGestures } from '@/hooks/useGestures'
import { useContextMenuStore } from '@/store/contextMenuStore'
import { useHoveredEventStore } from '@/store/hoveredEventStore'
import { useDragModifierStore } from '@/store/dragModifierStore'
import { safeCalDAVUpdate } from '@/lib/caldavHelpers'
import { completeTaskAndSync } from '@/lib/taskCompletion'
import { useTaskContextMenuItems } from '../hooks/useTaskContextMenuItems'
import { deleteEventWithUndo } from '@/lib/deleteWithUndo'
import { deleteRecurringOccurrence } from '@/lib/recurrenceDelete'
import { showToast } from '@/lib/toast'

import {
  extractOriginalEventId,
  findEventById,
  hasDueTime,
  formatTravelDuration,
} from '@/lib/events'
import { hapticIfEnabled } from '@/lib/haptics'
import { LocationLink } from './LocationLink'
import { EventBackground } from '@/components/common/EventBackground'
import { matchEventBackground } from '@/lib/eventBackground'
import { MINUTE_SNAP_INTERVAL, timedDragStartMinutes } from '../lib/dragSnap'
import { eventLastDay } from '../lib/multiDayFragments'
import { TaskCollapseToggle } from './TaskCollapseToggle'
import styles from './EventCard.module.css'

/** Below this rendered height a card only has room for a single line of text. */
const TIGHT_CARD_HEIGHT = 42

/** `America/Los_Angeles` -> `Los Angeles`. The region prefix is noise on a card. */
function shortZoneLabel(timezone: string): string {
  return (timezone.split('/').pop() ?? timezone).replace(/_/g, ' ')
}
import { duplicateEventWithSync } from '@/lib/duplicateWithSync'

interface EventCardProps {
  event: CalendarEvent
  onClick?: (event: CalendarEvent) => void
  onContentHeightChange?: (id: string, height: number) => void
  compact?: boolean
  isDragging?: boolean
  enableResize?: boolean
  hideTopRadius?: boolean
  isMobileMonth?: boolean
  monthView?: boolean
  transparent?: boolean
  hourHeight?: number
  dotMode?: boolean
  /** Suppress the task's due-time line. Used by week/day view, where the
   *  card's position on the timeline already conveys the time. */
  hideDueTime?: boolean
  /** Make a tap on the card a no-op and let it bubble to whatever is behind
   *  it. Used by the compact-mobile month view, where the dots are density
   *  indicators rather than targets and the tap belongs to the day cell.
   *  Drag, resize and the long-press context menu are unaffected. */
  clickDisabled?: boolean
  /** Keep a spanning pill's continuation visually label-free after its first day. */
  hideFragmentTitle?: boolean
  /** Month view: day cells the title may overflow across before it is clipped. */
  fragmentSpanDays?: number
  /** Subtask disclosure state supplied by the containing task surface. */
  taskHasSubtasks?: boolean
  taskSubtasksCollapsed?: boolean
  taskSubtaskCount?: number
  onToggleTaskSubtasks?: (trigger: HTMLButtonElement) => void
  taskSubtasksPopup?: boolean
}

export const EventCard = React.memo(function EventCard({
  event,
  onClick,
  onContentHeightChange,
  compact = false,
  isDragging = false,
  enableResize = true,
  hideTopRadius = false,
  isMobileMonth = false,
  monthView = false,
  transparent = false,
  hourHeight = 60,
  dotMode = false,
  hideDueTime = false,
  clickDisabled = false,
  hideFragmentTitle = false,
  fragmentSpanDays,
  taskHasSubtasks = false,
  taskSubtasksCollapsed = false,
  taskSubtaskCount,
  onToggleTaskSubtasks,
  taskSubtasksPopup = false,
}: EventCardProps): JSX.Element {
  const { t } = useTranslation('calendar')
  const categoryAppearance = useCategoryEventStyle(event)
  const categoryPresentation = categoryStyleProps(dotMode ? {} : categoryAppearance)
  useHomeTimezone()
  const useCategoryColors = useSettingsStore((state) => state.useCategoryColors)
  const calendar = useCalendarStore((state) =>
    state.calendars.find((candidate) => candidate.id === event.calendarId)
  )
  const category = useCalendarStore((state) => {
    if (!useCategoryColors) return undefined
    const categoryValue = event.categories?.[0]
    if (!categoryValue) return undefined

    return state.categories.find((candidate) =>
      isUUID(categoryValue) ? candidate.id === categoryValue : candidate.name === categoryValue
    )
  })
  const openModal = useCalendarStore((state) => state.openModal)
  const openPreview = useCalendarStore((state) => state.openPreview)
  const closePreview = useCalendarStore((state) => state.closePreview)
  // Subscribe to a boolean rather than the raw id so a preview opening on a
  // different card doesn't re-render every EventCard in the grid.
  const isPreviewing = useCalendarStore((state) => state.previewEventId === event.id)
  const updateEvent = useCalendarStore((state) => state.updateEvent)
  const completeTask = useCalendarStore((state) => state.completeTask)
  const completeTaskOccurrence = useCalendarStore((state) => state.completeTaskOccurrence)
  const completeTaskOccurrenceRolling = useCalendarStore((state) => state.completeTaskOccurrenceRolling)
  const getCalendar = useCalendarStore((state) => state.getCalendar)
  const deleteEvent = useCalendarStore((state) => state.deleteEvent)
  const addEvent = useCalendarStore((state) => state.addEvent)
  const timeFormat = useSettingsStore((state) => state.timeFormat)
  const defaultDuration = useSettingsStore((state) => state.defaultDuration)
  const {
    deleteEvent: deleteCalDAVEvent,
    updateEvent: updateCalDAVEvent,
    createEvent: createCalDAVEvent,
    saveRecurrenceOverride,
    saveRollingTaskCompletion,
  } = useCalDAV()
  // Cross-fragment hover: a multi-day event is rendered as separate cards per
  // grid cell. Share one hover highlight by tracking the hovered id in a store.
  // Subscribe to a boolean so only the previously- and newly-hovered cards
  // re-render, not every card in the grid.
  const isSharedHovered = useHoveredEventStore((state) => state.hoveredEventId === event.id)
  const setHoveredEventId = useHoveredEventStore((state) => state.setHoveredEventId)
  const isDuplicateModifierHeld = useDragModifierStore((state) => state.isDuplicateModifierHeld)
  const openMenuId = useContextMenuStore((state) => state.openMenuId)
  const openMenu = useContextMenuStore((state) => state.openMenu)
  const closeMenu = useContextMenuStore((state) => state.closeMenu)

  const menuId = `event-${event.id}`
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const originalEventId = extractOriginalEventId(event.id)

  const [isResizing, setIsResizing] = useState(false)
  const [didInteract, setDidInteract] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = contentRef.current
    if (!node || !onContentHeightChange || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      // Include top padding and breathing room for pen marks, icons and the next card.
      onContentHeightChange(event.id, Math.ceil(node.offsetTop + node.offsetHeight + 6))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [event.id, onContentHeightChange])

  const resizeStartY = useRef<number | null>(null)
  const pointerStartPos = useRef<{ x: number; y: number } | null>(null)
  const resizeStartEnd = useRef<Date | null>(null)
  const handleResizeMoveRef = useRef<((e: PointerEvent) => void) | null>(null)
  const handleResizeEndRef = useRef<(() => void) | null>(null)

  const { bind } = useGestures({
    onLongPress: ({ x, y }) => {
      // Touch long-presses are now handled by dnd-kit's TouchSensor + the
      // useDndMonitor above; this path stays for mouse (holding the button
      // down without moving), which dnd-kit's distance-based MouseSensor
      // never claims.
      if (isCurrentDraggingRef.current) return
      hapticIfEnabled('medium')
      openMenu(menuId)
      setContextMenu({ x, y })
    },
    onTap: ({ x, y }) => {
      pointerStartPos.current = { x, y }
    },
    longPressDelay: 400,
    swipeThreshold: 30,
  })

  useEffect(() => {
    // Closes on a *different* card's menu opening (openMenuId set to another
    // id) and on a global closeMenu() call (openMenuId set to null, e.g. from
    // handleDragStart/handleResizeStart) — not just the "different id" case.
    if (contextMenu && openMenuId !== menuId) {
      setContextMenu(null)
    }
  }, [openMenuId, menuId])

  const isRecurring = !!event.recurrence || !!event.rruleString
  const isRecurringInstance = !!originalEventId
  const isReadOnlyCalendar = calendar?.readOnly === true
  // Drag-and-drop is disabled for any recurring event (master or generated
  // instance) and for exceptions. The "which occurrence?" question has to
  // be answered via the RecurrenceDialog in the modal, so we force the user
  // through the modal instead of silently moving the whole series. Webcal
  // subscriptions are read-only for the same reason EventModal blocks
  // save/delete on them (see isCalendarReadOnly() in calendarStore.ts).
  const disableDirectEdit = isRecurring || isRecurringInstance || isReadOnlyCalendar

  // Drag metadata lives in the device frame (the frame the drop preview and
  // drop handlers snap in): TZID events store naive wall clocks in the event
  // zone, so resolve through toEventInstant — a Copenhagen 10:00 event viewed
  // in New York drags from 04:00 (240), not 10:00 (600).
  const dragStartMinutes = event.isAllDay
    ? undefined
    : timedDragStartMinutes(event.start, event.timezone)

  // Each fragment of a multi-day event shares event.id, which would give
  // duplicate draggable ids. Encode the fragment's day so drag handling knows
  // which day was grabbed and can move the whole span by the right offset.
  const draggableId = event.isFragment
    ? `${event.id}::${format(
        event.isAllDay ? parseISO(event.start) : toEventInstant(event.start, event.timezone),
        'yyyy-MM-dd'
      )}`
    : event.id

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    activatorEvent,
    isDragging: isCurrentDragging,
  } = useDraggable({
    id: draggableId,
    // Carry the layout variant so the DragOverlay can render a preview that
    // matches the source card (e.g. keep a compact pill looking like a pill
    // instead of expanding into a full card). `startMinutes` lets the time-grid
    // views snap the drag to quarter hours; all-day events omit it.
    data: { compact, monthView, dotMode, isMobileMonth, startMinutes: dragStartMinutes },
    disabled: disableDirectEdit,
  })

  // On touch, dnd-kit's TouchSensor (see DayView/WeekView/CalendarGrid) now owns
  // the "hold to pick up" gesture so it can win the race against the browser's
  // native long-press-to-select-text/context-menu behavior. That means by the
  // time our own 400ms long-press timer below would fire, dnd-kit has usually
  // already claimed the gesture — guard against opening the menu on top of an
  // active drag below. If the touch never actually moved (a plain press-and-
  // hold with no drag), the effect further down opens the menu instead once
  // dnd-kit releases it, so the old context-menu gesture still works.
  const isCurrentDraggingRef = useRef(isCurrentDragging)
  useEffect(() => {
    isCurrentDraggingRef.current = isCurrentDragging
  }, [isCurrentDragging])

  // dnd-kit's TouchSensor activates from the raw `touchstart` event (a
  // TouchEvent, not a PointerEvent — it has no `.pointerType`/`.clientX`;
  // coordinates live in `.touches[0]`), while MouseSensor activates from a
  // real MouseEvent. Both need their own coordinate extraction below.
  const activatorEventRef = useRef<Event | null>(null)
  const dragMaxDistanceRef = useRef(0)
  useEffect(() => {
    if (!isCurrentDragging) return
    if (activatorEvent) activatorEventRef.current = activatorEvent
    if (transform) {
      dragMaxDistanceRef.current = Math.max(
        dragMaxDistanceRef.current,
        Math.hypot(transform.x, transform.y)
      )
    }
  }, [isCurrentDragging, transform, activatorEvent])

  const wasDraggingRef = useRef(false)
  useEffect(() => {
    if (isCurrentDragging) {
      wasDraggingRef.current = true
      return
    }
    if (!wasDraggingRef.current) return
    wasDraggingRef.current = false
    const activator = activatorEventRef.current
    const distance = dragMaxDistanceRef.current
    dragMaxDistanceRef.current = 0
    // Picked up (via TouchSensor's delay) but never actually dragged anywhere
    // — treat it the same as the old long-press-for-menu gesture. Only for
    // touch: a MouseSensor pickup has its own distance-based activation, so a
    // 0-distance mouse "drag" isn't a real gesture worth treating as anything.
    const touch =
      activator && 'touches' in activator
        ? ((activator as TouchEvent).touches[0] ?? (activator as TouchEvent).changedTouches[0])
        : null
    if (touch && distance < 5) {
      hapticIfEnabled('medium')
      openMenu(menuId)
      setContextMenu({ x: touch.clientX, y: touch.clientY })
    }
  }, [isCurrentDragging])

  const eventColor = getEventColorFromSources(event, {
    categoryColor: category?.color,
    calendarColor: calendar?.color,
    useCategoryColors,
  })
  const isTask = event.type === 'task'
  const isSubtask = isTask && Boolean(event.parentTaskId)
  const showTaskCollapse = isTask && taskHasSubtasks && Boolean(onToggleTaskSubtasks)
  // Reschedule + done/not-done for task pills, shared with the tasks list and
  // the sidebar. Delete stays this card's own — it also drives the recurring
  // this/all dialog below.
  const { items: taskMenuItems } = useTaskContextMenuItems(isTask ? event : null, {
    includeDelete: false,
  })
  // Decorative keyword icon — only on full-size cards, never on the dense
  // "pill" variants (compact / dot / mobile-month) where there's no room, and
  // only when the user hasn't turned event icons off.
  const showEventIcons = useSettingsStore((state) => state.showEventIcons)
  const showBackground = showEventIcons && !compact && !dotMode && !isMobileMonth && !isTask
  const backgroundId = showBackground ? matchEventBackground(event.title || event.location) : null
  // Multi-day detection must also compare device-frame dates: the cross-midnight
  // TZID case (23:30 → 01:00 in Copenhagen, viewed in New York) is a single
  // device day, so it must not be styled/flagged multi-day. All-day events stay
  // on parseISO — floating dates, whose device date is the day itself.
  const isMultiDay = !isSameDay(
    event.isAllDay ? parseISO(event.start) : toEventInstant(event.start, event.timezone),
    event.isAllDay ? parseISO(event.end) : eventLastDay(event)
  )
  // Timed grid cards take their height from the event's duration, so the card
  // can work out up front how much vertical room it has. A half-hour slot only
  // fits one line of text — lay title and time out side by side there instead
  // of stacking them and clipping the second line mid-glyph.
  const gridHeightPx =
    compact || monthView || isDragging || event.isAllDay || isTask
      ? null
      : ((toEventInstant(event.end, event.timezone).getTime() -
          toEventInstant(event.start, event.timezone).getTime()) /
          3600000) *
        hourHeight
  const isTight = gridHeightPx !== null && gridHeightPx > 0 && gridHeightPx < TIGHT_CARD_HEIGHT

  const isFragmentMiddle = event.isFragment && !event.isFirstFragment && !event.isLastFragment
  const isFragmentFirst = event.isFragment && event.isFirstFragment
  const isFragmentLast = event.isFragment && event.isLastFragment
  const hasFragmentTitle = event.isFragment && !hideFragmentTitle
  const titleStyle = hideFragmentTitle
    ? ({ visibility: 'hidden' } as const)
    : fragmentSpanDays
      ? ({ '--fragment-span': fragmentSpanDays } as React.CSSProperties)
      : undefined

  const handleClick = (e: React.MouseEvent): void => {
    let moved = false
    if (pointerStartPos.current) {
      const dx = e.clientX - pointerStartPos.current.x
      const dy = e.clientY - pointerStartPos.current.y
      moved = Math.abs(dx) > 5 || Math.abs(dy) > 5
      pointerStartPos.current = null
    }

    if (isCurrentDragging || isResizing || didInteract || moved) {
      e.stopPropagation()
      setDidInteract(false)
      return
    }

    // Deliberately before the stopPropagation below: the tap has to reach the
    // day cell underneath for the cell to handle it.
    if (clickDisabled) return

    e.stopPropagation()

    // Ctrl/Cmd+click is a shortcut for the context menu's "Duplicate" action.
    if ((e.ctrlKey || e.metaKey) && !isReadOnlyCalendar) {
      duplicateEventWithSync({ eventId: event.id, createCalDAVEvent })
      return
    }

    if (isPreviewing) {
      closePreview()
      openModal(undefined, undefined, event.id)
      return
    }

    if (onClick) {
      onClick(event)
    } else {
      openPreview(event.id, { x: e.clientX, y: e.clientY })
    }
  }

  const handleResizeStart = (e: React.PointerEvent): void => {
    e.stopPropagation()
    // Defense-in-depth: the resize handle isn't rendered for recurring events
    // (see the JSX below), so this guard is unreachable today. Kept so that
    // if a future code path ever wires a resize trigger to a recurring card,
    // the modal stays the only path for duration changes on recurring events.
    if (disableDirectEdit) return
    // A card's own context menu can still be open (e.g. a long-press-hold that
    // didn't move far enough to count as a drag) when a resize starts.
    closeMenu()
    setContextMenu(null)
    // Don't preventDefault and don't flip isResizing/didInteract here — let the
    // click fire if the user just taps. Both flags are flipped inside
    // handleResizeMove once the pointer has moved more than a few px.
    resizeStartY.current = e.clientY
    resizeStartEnd.current = toEventInstant(event.end, event.timezone)

    // Remove any previously attached listeners to prevent accumulation
    if (handleResizeMoveRef.current) {
      document.removeEventListener('pointermove', handleResizeMoveRef.current)
    }
    if (handleResizeEndRef.current) {
      document.removeEventListener('pointerup', handleResizeEndRef.current)
      document.removeEventListener('pointercancel', handleResizeEndRef.current)
    }

    const startEndTime = resizeStartEnd.current.getTime()
    let pendingEnd: string | undefined

    const handleResizeMove = (moveEvent: PointerEvent): void => {
      if (resizeStartY.current === null || resizeStartEnd.current === null) return

      const deltaY = moveEvent.clientY - resizeStartY.current
      // Only flag as a real interaction once the pointer moves more than a few px.
      // This lets a pure tap on the resize handle still trigger the card's click.
      if (Math.abs(deltaY) > 4) {
        setIsResizing(true)
        setDidInteract(true)
      }
      const rawDeltaMinutes = (deltaY / hourHeight) * 60
      const deltaMinutes = Math.round(rawDeltaMinutes / MINUTE_SNAP_INTERVAL) * MINUTE_SNAP_INTERVAL
      const newEnd = new Date(resizeStartEnd.current.getTime() + deltaMinutes * 60 * 1000)

      if (newEnd > toEventInstant(event.start, event.timezone)) {
        // Keep the stored shape (floating, UTC or TZID) so DTEND is written
        // in the same form as DTSTART.
        pendingEnd = formatMovedInstant(event.end, event.timezone, newEnd)
        if (isWriter()) updateEvent(event.id, { end: pendingEnd })
      }
    }

    const handleResizeEnd = async (): Promise<void> => {
      setIsResizing(false)
      resizeStartY.current = null
      resizeStartEnd.current = null
      document.removeEventListener('pointermove', handleResizeMove)
      document.removeEventListener('pointerup', handleResizeEnd)
      document.removeEventListener('pointercancel', handleResizeEnd)
      handleResizeMoveRef.current = null
      handleResizeEndRef.current = null

      // A browsing tab keeps the proposed end local until the gesture is complete.
      if (!isWriter()) {
        if (!pendingEnd || !(await editEventHere(event))) return
        updateEvent(event.id, { end: pendingEnd })
      }

      // The pointer moves only touched the store; send the result once.
      const saved = useCalendarStore.getState().events.find((item) => item.id === event.id)
      if (saved && toEventInstant(saved.end, saved.timezone).getTime() !== startEndTime) {
        void safeCalDAVUpdate(updateCalDAVEvent, saved.calendarId, saved, {})
      }
    }

    handleResizeMoveRef.current = handleResizeMove
    handleResizeEndRef.current = handleResizeEnd
    document.addEventListener('pointermove', handleResizeMove)
    document.addEventListener('pointerup', handleResizeEnd)
    // Without touch-action: none, the browser can decide partway through a
    // touch-resize that this is actually a scroll attempt and cancel the
    // pointer sequence (fires pointercancel, not pointerup) — which is why
    // resizing used to stop dead after the first ~quarter-hour of movement.
    // touch-action: none (below, in CSS) prevents that misinterpretation; this
    // listener is a defense-in-depth fallback that still ends resizing cleanly
    // if a cancel ever does happen, rather than leaving stale listeners.
    document.addEventListener('pointercancel', handleResizeEnd)
  }

  // A card that unmounts mid-resize finishes it, so the new end is still saved.
  useEffect(() => {
    return () => handleResizeEndRef.current?.()
  }, [])

  const style = transform
    ? ({
        '--event-color': eventColor,
        // Ctrl+drag duplicates rather than moves. dnd-kit translates the
        // source node by the same delta as the DragOverlay clone, so
        // leaving `transform` on here would just make the source follow
        // the cursor too, stacked on the overlay — indistinguishable from
        // a normal move. Pin it in place instead: no transform, full
        // opacity, so it visibly "stays behind" while only the overlay
        // clone (with the duplicate badge) follows the pointer.
        transform: isDuplicateModifierHeld
          ? undefined
          : `translate3d(${transform.x}px, ${transform.y}px, 0)`,
        cursor: isDuplicateModifierHeld ? 'copy' : 'grabbing',
        zIndex: isDuplicateModifierHeld ? undefined : 1000,
        opacity: isDuplicateModifierHeld ? 1 : 0,
      } as React.CSSProperties)
    : ({
        '--event-color': eventColor,
        cursor: disableDirectEdit ? 'pointer' : 'grab',
      } as React.CSSProperties)

  const handleContextMenu = (e: React.MouseEvent): void => {
    // Always suppress the native menu — including the one Android's WebView
    // synthesizes on its own from a long-press, entirely independently of
    // dnd-kit/useGestures. Still preventDefault unconditionally so that native
    // menu never flashes up, but only actually open ours for a real
    // right-click (button 2); a touch-originated long-press reports button 0
    // here and is already handled by the drag-end effect above once the pick
    // up ends without movement. Without this guard, that native touch
    // long-press event reopened the menu on top of an in-progress drag,
    // regardless of what dnd-kit/useGestures had already decided.
    e.preventDefault()
    e.stopPropagation()
    if (e.button !== 2) return
    openMenu(menuId)
    setContextMenu({ x: e.clientX, y: e.clientY })
  }

  const handleCheckboxClick = async (e: React.MouseEvent): Promise<void> => {
    e.stopPropagation()
    if (isReadOnlyCalendar) return
    const control = e.currentTarget
    const newCompleted = !event.completed
    try {
      await completeTaskAndSync(event, newCompleted, {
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
      // The CalDAV hook queues failed writes and surfaces their status.
    }
  }

  return (
    <>
      <div
        ref={setNodeRef}
        style={{ ...style, ...categoryPresentation.style }}
        data-category-texture={categoryPresentation['data-category-texture']}
        data-category-sketch={!dotMode && categoryAppearance.sketch ? 'true' : undefined}
        data-event-card
        data-component="event-card"
        data-tab-busy={isResizing || isCurrentDragging}
        role="button"
        tabIndex={0}
        aria-label={
          isTask
            ? event.isAllDay
              ? t('modals.eventCard.allDayAriaLabel', {
                  title: event.taskStatus === 'CANCELLED' ? event.title + ' · ' + t('ui.task.cancelled') : event.title,
                  subtask: isSubtask ? t('modals.eventCard.subtaskSuffix') : '',
                })
              : t('modals.eventCard.taskAriaLabel', {
                  title: event.taskStatus === 'CANCELLED' ? event.title + ' · ' + t('ui.task.cancelled') : event.title,
                  subtask: isSubtask ? t('modals.eventCard.subtaskSuffix') : '',
                  completed: event.completed ? t('modals.eventCard.completedSuffix') : '',
                  due: event.dueDate
                    ? t('modals.eventCard.dueSuffix', {
                        time: formatEventTime(event.dueDate, event.timezone, timeFormat),
                      })
                    : '',
                })
            : event.isAllDay
              ? t('modals.eventCard.allDayAriaLabel', { title: event.title, subtask: '' })
              : t('modals.eventCard.timedAriaLabel', {
                  title: event.title,
                  start: formatEventTime(event.start, event.timezone, timeFormat),
                  end: formatEventTime(event.end, event.timezone, timeFormat),
                })
        }
        {...(isMultiDay ? { 'data-multi-day': '' } : {})}
        {...(isTight ? { 'data-tight': '' } : {})}
        {...(isFragmentFirst ? { 'data-fragment-first': '' } : {})}
        {...(isFragmentMiddle ? { 'data-fragment-middle': '' } : {})}
        {...(isFragmentLast ? { 'data-fragment-last': '' } : {})}
        {...(disableDirectEdit
          ? {
              'data-no-drag': '',
              title: isReadOnlyCalendar
                ? t('modals.eventCard.clickToViewReadOnly')
                : t('modals.eventCard.clickToEditRecurring'),
            }
          : {})}
        className={`${styles.card} ${compact ? styles.compact : ''} ${isCurrentDragging || isDragging ? styles.dragging : ''} ${isResizing ? styles.resizing : ''} ${hideTopRadius ? styles.noTopRadius : ''} ${isTask ? styles.task : ''} ${isSubtask && monthView ? styles.subtask : ''} ${isClosed(event) ? styles.completed : ''} ${isClosed(event) ? styles.isDone : ''} ${isMobileMonth ? styles.mobileMonth : ''} ${monthView ? styles.monthView : ''} ${transparent ? styles.transparent : ''} ${isMultiDay ? styles.multiDay : ''} ${isFragmentMiddle ? styles.fragmentMiddle : ''} ${isFragmentFirst ? styles.fragmentFirst : ''} ${isFragmentLast ? styles.fragmentLast : ''} ${hasFragmentTitle ? styles.fragmentTitle : ''} ${dotMode ? styles.dot : ''} ${isTight ? styles.tight : ''} ${event.isFragment && isSharedHovered ? styles.hovered : ''} ${disableDirectEdit ? styles.noDrag : ''}`}
        onContextMenu={handleContextMenu}
        onClick={handleClick}
        // role="button" requires Enter and Space activation for keyboard
        // users. The drag/resize listeners in `bind` are pointer-only
        // (mouse + touch) so they don't conflict with key handling here.
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleClick(e as unknown as React.MouseEvent)
          }
        }}
        onMouseEnter={event.isFragment ? () => setHoveredEventId(event.id) : undefined}
        onMouseLeave={event.isFragment ? () => setHoveredEventId(null) : undefined}
        {...bind}
      >
        {backgroundId && <EventBackground id={backgroundId} className={styles.keywordBackground} />}
        {isDragging && isDuplicateModifierHeld && (
          <div className={styles.duplicateBadge} title={t('modals.eventCard.dropToDuplicate')}>
            <DuplicateIcon />
          </div>
        )}
        {event.syncStatus === 'failed' && (
          <div className={styles.syncFailedIcon} title={t('modals.eventCard.syncFailed')}>
            <SyncWarningIcon />
          </div>
        )}
        {(isRecurring || (event.attachments && event.attachments.length > 0)) && (
          <div className={styles.iconGroup}>
            {event.attachments && event.attachments.length > 0 && (
              <div
                className={styles.attachmentIcon}
                title={t('modals.eventCard.attachmentCount', { count: event.attachments.length })}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path
                    d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            )}
            {isRecurring && (
              <div className={styles.recurringIcon}>
                <RecurringIcon />
              </div>
            )}
          </div>
        )}
        {isTask && (
          <button
            className={`${styles.checkbox} ${styles.taskCheckbox}`}
            data-status={event.taskStatus}
            onClick={handleCheckboxClick}
            disabled={isReadOnlyCalendar}
            aria-label={event.taskStatus === 'CANCELLED' ? t('ui.task.reopen') : t('modals.eventCard.toggleCompletion')}
          >
            {isClosed(event) ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={event.taskStatus === 'CANCELLED' ? 'M3 21L21 3' : 'M5 13l4 4L19 7'} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
          </button>
        )}
        {isTask ? (
          <>
            <div
              ref={contentRef}
              data-component="event-card-content"
              className={`${styles.dragContent} ${showTaskCollapse ? styles.dragContentWithCollapse : ''}`}
              onPointerDown={(e) => {
                e.stopPropagation()
                pointerStartPos.current = { x: e.clientX, y: e.clientY }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  e.stopPropagation()
                  handleClick(e as unknown as React.MouseEvent)
                }
              }}
              {...listeners}
              {...attributes}
            >
              {isSubtask && monthView && !dotMode && (
                <span
                  className={styles.subtaskMarker}
                  aria-hidden="true"
                  title={t('modals.eventCard.subtask')}
                >
                  ↳
                </span>
              )}
              <div
                className={styles.title}
                title={event.title}
                style={titleStyle}
                aria-hidden={hideFragmentTitle || undefined}
              >
                <CategoryStyleTitle title={event.title} appearance={categoryAppearance} />
              </div>
              {!hideDueTime && hasDueTime(event) && event.dueDate && (
                <div className={styles.dueDate}>
                  {formatEventTime(event.dueDate, event.timezone, timeFormat)}
                </div>
              )}
            </div>
            {showTaskCollapse && onToggleTaskSubtasks && (
              <TaskCollapseToggle
                taskTitle={event.title}
                collapsed={taskSubtasksCollapsed}
                hiddenCount={taskSubtaskCount}
                onToggle={onToggleTaskSubtasks}
                className={dotMode ? styles.dotTaskCollapseToggle : styles.cardTaskCollapseToggle}
                actionLabel={taskSubtasksPopup ? `Show subtasks for "${event.title}"` : undefined}
                component={
                  taskSubtasksPopup ? 'task-subtasks-popup-trigger' : 'task-collapse-toggle'
                }
              />
            )}
          </>
        ) : (
          <>
            <div
              ref={contentRef}
              data-component="event-card-content"
              className={styles.dragContent}
              onPointerDown={(e) => {
                e.stopPropagation()
                pointerStartPos.current = { x: e.clientX, y: e.clientY }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  e.stopPropagation()
                  handleClick(e as unknown as React.MouseEvent)
                }
              }}
              {...listeners}
              {...attributes}
            >
              <div
                className={styles.title}
                title={event.title}
                style={titleStyle}
                aria-hidden={hideFragmentTitle || undefined}
              >
                <CategoryStyleTitle title={event.title} appearance={categoryAppearance} />
              </div>
              {(() => {
                const timeText =
                  !compact && !event.isAllDay
                    ? isFragmentFirst
                      ? `${formatEventTime(event.start, event.timezone, timeFormat)} - ${formatHome(toEventInstant(event.originalEnd || event.end, event.timezone), 'MMM d')}`
                      : isFragmentMiddle
                        ? `${formatHome(toEventInstant(event.originalStart || event.start, event.timezone), 'MMM d')} - ${formatHome(toEventInstant(event.originalEnd || event.end, event.timezone), 'MMM d')}`
                        : isFragmentLast
                          ? `${formatHome(toEventInstant(event.originalStart || event.start, event.timezone), 'MMM d')} - ${formatEventTime(event.end, event.timezone, timeFormat)}`
                          : `${formatEventTime(event.start, event.timezone, timeFormat)} - ${formatEventTime(event.end, event.timezone, timeFormat)}`
                    : event.isAllDay
                      ? t('modals.eventCard.allDay')
                      : null
                const locText = event.location || null
                // The zone rides on the time line rather than below it: a
                // short card clips anything on a second row.
                const tzText =
                  !compact && event.timezone && event.timezone !== homeTimezone()
                    ? shortZoneLabel(event.timezone)
                    : null
                if (!timeText && !tzText && !locText) return null
                return (
                  <div className={styles.meta}>
                    {timeText && (
                      <span
                        className={styles.time}
                        style={{ '--time-chars': timeText.length } as React.CSSProperties}
                      >
                        {timeText}
                      </span>
                    )}
                    {tzText && (
                      <span
                        className={styles.tzInline}
                        title={event.timezone}
                        data-component="event-card-zone"
                      >
                        {tzText}
                      </span>
                    )}
                    {locText && (
                      <>
                        {(timeText || tzText) && <span className={styles.metaDot}>·</span>}
                        <LocationLink location={locText} className={styles.location} />
                      </>
                    )}
                  </div>
                )
              })()}
              {event.travelDuration && (
                <div className={styles.travelTime}>
                  <TravelIcon />
                  <span>{formatTravelDuration(event.travelDuration)}</span>
                </div>
              )}
            </div>
            {/* Only the last day's card ends where the event does. */}
            {enableResize && !disableDirectEdit && (!event.isFragment || event.isLastFragment) && (
              <div
                className={styles.resizeHandle}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  handleResizeStart(e)
                }}
              />
            )}
          </>
        )}
      </div>
      {contextMenu &&
        createPortal(
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            menuId={menuId}
            beforeEdit={() => editEventHere(event)}
            onClose={() => {
              closeMenu()
              setContextMenu(null)
            }}
            items={[
              {
                label: t('modals.eventCard.edit'),
                onClick: () => {
                  openModal(undefined, undefined, event.id)
                },
                icon: <EditIcon />,
              },
              ...taskMenuItems,
              // Convert/Duplicate/Delete all write into event.calendarId — for a
              // read-only webcal subscription that would either be silently
              // wiped on the next refresh (diff-by-id sees an id the feed
              // doesn't have) or mutate synced data, so they're hidden rather
              // than allowed and then undone. "Edit" still works — it opens
              // the modal, which shows the same read-only notice.
              ...(isReadOnlyCalendar
                ? []
                : [
                    {
                      label: isTask
                        ? t('modals.eventCard.convertToEvent')
                        : t('modals.eventCard.convertToTask'),
                      onClick: async () => {
                        const newType = isTask ? 'event' : 'task'
                        // The event modal's calendar picker only offers
                        // calendars that support the required component
                        // (VEVENT/VTODO), so switching type there can't land
                        // on an incompatible calendar. This shortcut bypasses
                        // that picker, so check directly: without this, an
                        // event on an events-only calendar becomes a task
                        // whose calendar doesn't support VTODO, and the modal's
                        // Save button — which requires calendarId to be in
                        // compatibleCalendars — is permanently disabled.
                        const requiredComponent = newType === 'task' ? 'VTODO' : 'VEVENT'
                        if (
                          calendar?.supportedComponents &&
                          !calendar.supportedComponents.includes(requiredComponent)
                        ) {
                          showToast(
                            newType === 'task'
                              ? t('modals.eventCard.calendarDoesNotSupportTasks', {
                                  name: calendar.name,
                                })
                              : t('modals.eventCard.calendarDoesNotSupportEvents', {
                                  name: calendar.name,
                                })
                          )
                          return
                        }
                        // Converting to a task needs a due date, or it silently
                        // drops out of every date-based view (AgendaView, the
                        // Week/Day timeline) since those key off dueDate, not
                        // start/end. Carry the event's start over as the due
                        // date; converting back to an event clears it since
                        // start/end already hold the real time.
                        // A recurring occurrence's id is the synthetic
                        // `${masterId}-${occurrenceKey}` and matches nothing in
                        // the store, so updating it was a silent no-op — the
                        // conversion just didn't happen. Convert the series.
                        const target =
                          findEventById(useCalendarStore.getState().events, event.id) ?? event
                        const updates: Partial<CalendarEvent> = {
                          type: newType,
                          dueDate: newType === 'task' ? target.start : undefined,
                        }
                        if (newType === 'event') {
                          // A task's `end` is its DUE (see parseVTodo, which sets
                          // `end = dueDate || start`) — an anchor, not the end of a
                          // range. A whole-day task's DUE is typically the following
                          // midnight, so inheriting it as an event end made the
                          // converted event span two days in the month grid, which
                          // splits anything with start/end on different dates.
                          // Tasks are filtered out of that grid, which is why the bad
                          // end only ever showed up after converting. Build a real
                          // single-day range off the date the task actually sat on.
                          const anchor = target.dueDate || target.start
                          const day = anchor.split('T')[0]
                          if (target.isAllDay) {
                            // All-day events store `end` as the inclusive last day at
                            // midnight (see EventModal's endDateTime).
                            updates.start = `${day}T00:00:00`
                            updates.end = `${day}T00:00:00`
                          } else {
                            updates.start = anchor
                            updates.end = new Date(
                              parseISO(anchor).getTime() + defaultDuration * 60000
                            ).toISOString()
                          }
                          // Task-only state has no meaning on an event, and a
                          // leftover `completed` keeps rendering the struck-through
                          // "done" styling.
                          updates.completed = undefined
                          updates.taskStatus = undefined
                          updates.percentComplete = undefined
                          updates.completedAt = undefined
                          updates.priority = undefined
                          updates.parentTaskId = undefined
                        }
                        updateEvent(target.id, updates)
                        await safeCalDAVUpdate(
                          updateCalDAVEvent,
                          target.calendarId,
                          { ...target, ...updates },
                          updates
                        )
                      },
                      icon: <EditIcon />,
                    },
                    {
                      label: t('modals.eventCard.duplicate'),
                      onClick: () =>
                        duplicateEventWithSync({ eventId: event.id, createCalDAVEvent }),
                      icon: <DuplicateIcon />,
                    },
                    {
                      label: t('modals.eventCard.delete'),
                      onClick: () => {
                        const isRecurring =
                          !!event.recurrence || !!event.rruleString || !!originalEventId
                        if (isRecurring) {
                          setShowDeleteDialog(true)
                        } else {
                          deleteEventWithUndo({
                            event,
                            deleteEvent,
                            addEvent,
                            createCalDAVEvent,
                            deleteCalDAVEvent,
                          })
                        }
                      },
                      icon: <DeleteIcon />,
                      danger: true,
                    },
                  ]),
            ]}
          />,
          document.body
        )}
      {showDeleteDialog &&
        createPortal(
          <DeleteDialog
            isOpen={showDeleteDialog}
            isTask={isTask}
            onClose={() => setShowDeleteDialog(false)}
            onConfirm={async (mode) => {
              const ok = await deleteRecurringOccurrence({
                mode,
                clickedEventId: event.id,
                originalEventId,
                events: useCalendarStore.getState().events,
                saveRecurrenceOverride,
                deleteEvent,
                addEvent,
                createCalDAVEvent,
                deleteCalDAVEvent,
              })
              if (!ok) return
              setShowDeleteDialog(false)
            }}
          />,
          document.body
        )}
    </>
  )
}, arePropsEqual)

// Recurrence occurrences are rebuilt as fresh objects on every expansion, so the
// default shallow `event` reference check never hits. Compare the fields the card
// actually renders instead, plus the primitive layout props.
//
// ⚠️ Keep in sync with CalendarEvent fields rendered by this component. If you
// add a rendered field to EventCard and forget to add it here, the card won't
// re-render when that field changes.
function arePropsEqual(prev: EventCardProps, next: EventCardProps): boolean {
  if (
    prev.onClick !== next.onClick ||
    prev.compact !== next.compact ||
    prev.isDragging !== next.isDragging ||
    prev.enableResize !== next.enableResize ||
    prev.hideTopRadius !== next.hideTopRadius ||
    prev.isMobileMonth !== next.isMobileMonth ||
    prev.monthView !== next.monthView ||
    prev.transparent !== next.transparent ||
    prev.hourHeight !== next.hourHeight ||
    prev.dotMode !== next.dotMode ||
    prev.hideDueTime !== next.hideDueTime ||
    prev.clickDisabled !== next.clickDisabled ||
    prev.hideFragmentTitle !== next.hideFragmentTitle ||
    prev.fragmentSpanDays !== next.fragmentSpanDays ||
    prev.taskHasSubtasks !== next.taskHasSubtasks ||
    prev.taskSubtasksCollapsed !== next.taskSubtasksCollapsed ||
    prev.taskSubtaskCount !== next.taskSubtaskCount ||
    prev.onToggleTaskSubtasks !== next.onToggleTaskSubtasks ||
    prev.taskSubtasksPopup !== next.taskSubtasksPopup
  ) {
    return false
  }

  const a = prev.event
  const b = next.event
  if (a === b) return true

  return (
    a.id === b.id &&
    a.calendarId === b.calendarId &&
    a.title === b.title &&
    a.start === b.start &&
    a.end === b.end &&
    a.isAllDay === b.isAllDay &&
    a.completed === b.completed && a.taskStatus === b.taskStatus &&
    a.location === b.location &&
    a.type === b.type &&
    a.color === b.color &&
    a.dueDate === b.dueDate &&
    a.syncStatus === b.syncStatus &&
    a.travelDuration === b.travelDuration &&
    a.rruleString === b.rruleString &&
    a.isFragment === b.isFragment &&
    a.isFirstFragment === b.isFirstFragment &&
    a.isLastFragment === b.isLastFragment &&
    a.originalStart === b.originalStart &&
    a.originalEnd === b.originalEnd &&
    a.timezone === b.timezone &&
    (a.attachments?.length ?? 0) === (b.attachments?.length ?? 0) &&
    (a.categories?.join(',') ?? '') === (b.categories?.join(',') ?? '')
  )
}

function DeleteIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
    </svg>
  )
}

function DuplicateIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </svg>
  )
}

function EditIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  )
}

function TravelIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-3-5H9L6 10l-2.5 1.1C2.7 11.3 2 12.1 2 13v3c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <circle cx="17" cy="17" r="2" />
      <path d="M8 12h8" />
    </svg>
  )
}

function SyncWarningIcon(): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  )
}
