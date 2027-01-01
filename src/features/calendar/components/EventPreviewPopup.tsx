import { LocationMapPreview } from './LocationMapPreview'
import { eventChanged, isWriter } from '@/lib/tabSession'
import { completionFeedback } from '../lib/taskFeedback'
import { type JSX, useRef, useEffect, useState, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { format, parseISO, isSameDay } from 'date-fns'
import { useTranslation } from 'react-i18next'
import {
  formatTime,
  formatEventTime,
  formatDisplayDate,
  numericDatePattern,
  toEventInstant,
  daysBetween,
  addDays,
} from '@/lib/datetime'
import { homeTimezone, useHomeTimezone } from '@/lib/homeTimezone'
import { materializeOccurrenceAt } from '@/lib/occurrenceExpansion'
import { showToast } from '@/lib/toast'
import { motion, AnimatePresence, animate } from 'framer-motion'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useSheetSwipeDismiss } from '@/hooks/useSheetSwipeDismiss'
import { useSettingsStore } from '@/store/settingsStore'
import {
  editEventHere,
  eventVersion,
  calendarMutesReminders,
  useCalendarStore,
} from '@/store/calendarStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { DeleteDialog } from './DeleteDialog'
import { RecurrenceDialog } from './RecurrenceDialog'
import { LocationLink } from './LocationLink'
import { LocationPicker } from './LocationPicker'
import type { Place } from '../lib/onlineLocations'
import { MarkdownView } from '@/lib/markdown'
import { RecurringIcon } from '@/components/common/icons'
import { EventBackground } from '@/components/common/EventBackground'
import { matchEventBackground } from '@/lib/eventBackground'
import { describeRecurrence } from '@/lib/recurrence'
import { hasDueTime, extractOriginalEventId } from '@/lib/events'
import type { CalendarEvent, RecurrenceEditMode } from '@/types'
import { deleteRecurringOccurrence } from '@/lib/recurrenceDelete'
import { buildMailtoUri } from '@/lib/mailtoInvite'
import { deleteEventWithUndo } from '@/lib/deleteWithUndo'
import { completeTaskAndSync } from '@/lib/taskCompletion'
import { getDirectSubtasks } from '@/lib/taskTree'
import { TimeField } from './TimeField'
import {
  buildEventUpdates,
  editNeedsScope,
  editValues,
  saveEventEdit,
  type Occurrence,
} from '../lib/eventEdits'
import styles from './EventPreviewPopup.module.css'

interface EventPreviewPopupProps {
  event: CalendarEvent
  position: { x: number; y: number }
  clickedEventId: string
}

export function EventPreviewPopup({
  event,
  position,
  clickedEventId,
}: EventPreviewPopupProps): JSX.Element {
  const { t } = useTranslation(['calendar', 'common'])
  useHomeTimezone()
  const popupRef = useRef<HTMLDivElement>(null)
  const timeFormat = useSettingsStore((state) => state.timeFormat)
  const dateFormat = useSettingsStore((state) => state.dateFormat)
  const showEventIcons = useSettingsStore((state) => state.showEventIcons)
  const defaultDuration = useSettingsStore((state) => state.defaultDuration)
  const openModal = useCalendarStore((state) => state.openModal)
  const closePreview = useCalendarStore((state) => state.closePreview)
  const events = useCalendarStore((state) => state.events)
  const calendars = useCalendarStore((state) => state.calendars)
  const completeTask = useCalendarStore((state) => state.completeTask)
  const completeTaskOccurrence = useCalendarStore((state) => state.completeTaskOccurrence)
  const completeTaskOccurrenceRolling = useCalendarStore(
    (state) => state.completeTaskOccurrenceRolling
  )
  const getCalendar = useCalendarStore((state) => state.getCalendar)
  const [isClosing, setIsClosing] = useState(false)
  const prefersReducedMotion = useReducedMotion()
  const isMobile = useIsMobile()
  const scrollRef = useRef<HTMLDivElement>(null)
  // On mobile the popup is a bottom sheet: it slides up on open and can be
  // swiped back down, both driven by this one motion value bound to its `y`.
  const sheetY = useSheetSwipeDismiss({
    enabled: isMobile,
    open: !isClosing,
    sheetRef: popupRef,
    scrollRef,
    onDismiss: closePreview,
    reducedMotion: prefersReducedMotion,
  })
  const animateClose = useCallback(() => {
    if (isClosing) return
    setIsClosing(true)
    // The sheet leaves the way it arrived — sliding down — rather than fading
    // in place, which reads as the panel blinking out on a phone.
    if (isMobile && !prefersReducedMotion) {
      animate(sheetY, window.innerHeight, { duration: 0.18, ease: 'easeIn' })
      setTimeout(() => closePreview(), 180)
      return
    }
    setTimeout(() => closePreview(), prefersReducedMotion ? 0 : 150)
  }, [closePreview, isClosing, isMobile, prefersReducedMotion, sheetY])
  const deleteEvent = useCalendarStore((state) => state.deleteEvent)
  const addEvent = useCalendarStore((state) => state.addEvent)
  const {
    createEvent: createCalDAVEvent,
    updateEvent: updateCalDAVEvent,
    saveRecurrenceOverride,
    saveRollingTaskCompletion,
    deleteEvent: deleteCalDAVEvent,
  } = useCalDAV()
  const originalEventId = extractOriginalEventId(clickedEventId)

  const recurrenceDescription = useMemo(() => describeRecurrence(event), [event])
  // For recurring event occurrences, the event prop is the parent series.
  // The actual occurrence start is encoded in clickedEventId after the parent id.
  const occurrenceStartISO = originalEventId
    ? clickedEventId.slice(originalEventId.length + 1)
    : null
  // An override is its own event, possibly moved away from the slot its id names.
  const occurrence = useMemo((): Occurrence => {
    const { start, end, dueDate } =
      occurrenceStartISO && !event.recurrenceId
        ? materializeOccurrenceAt(event, occurrenceStartISO)
        : event
    return { start, end, dueDate }
  }, [event, occurrenceStartISO])
  const effectiveStart = occurrence.start
  const effectiveEnd = occurrence.end

  const isMultiDay = !isSameDay(
    event.isAllDay
      ? parseISO(event.originalStart || event.start)
      : toEventInstant(event.originalStart || event.start, event.timezone),
    event.isAllDay
      ? parseISO(event.originalEnd || event.end)
      : toEventInstant(event.originalEnd || event.end, event.timezone)
  )
  const isTask = event.type === 'task'
  const currentTask = useMemo(() => {
    const storedTask = events.find((candidate) => candidate.id === event.id) ?? event
    if (!isTask || !occurrenceStartISO) return storedTask

    const occurrence = materializeOccurrenceAt(storedTask, occurrenceStartISO)
    const occurrenceOverride = events.find(
      (candidate) =>
        candidate.type === 'task' &&
        candidate.recurrenceId === occurrenceStartISO &&
        (candidate.uid === (storedTask.uid || storedTask.id) ||
          candidate.recurrenceMasterId === storedTask.id)
    )

    return occurrenceOverride
      ? {
          ...occurrence,
          completed: occurrenceOverride.completed,
          taskStatus: occurrenceOverride.taskStatus,
          percentComplete: occurrenceOverride.percentComplete,
          completedAt: occurrenceOverride.completedAt,
        }
      : occurrence
  }, [event, events, isTask, occurrenceStartISO])
  const directSubtasks = useMemo(
    () => (isTask ? getDirectSubtasks(events, event.id) : []),
    [event.id, events, isTask]
  )
  const parentTask = useMemo(
    () =>
      isTask && event.parentTaskId
        ? events.find((candidate) => candidate.id === event.parentTaskId)
        : undefined,
    [event.parentTaskId, events, isTask]
  )
  const isReadOnlyCalendar =
    calendars.find((calendar) => calendar.id === currentTask.calendarId)?.readOnly === true
  const taskCompleted = Boolean(currentTask.completed)

  const handleTaskCompletion = async (task: CalendarEvent, control: Element): Promise<void> => {
    if (calendars.find((calendar) => calendar.id === task.calendarId)?.readOnly === true) return
    try {
      await completeTaskAndSync(task, !task.completed, {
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
  // Phase 2 (C2): TZID events store naive wall clocks in the event zone. All-day
  // dates stay floating, since a zone conversion would shift them a day.
  const instantFor = (iso: string): Date =>
    event.isAllDay ? parseISO(iso) : toEventInstant(iso, event.timezone)
  const dateFormatPattern = numericDatePattern(dateFormat)

  const [editingField, setEditingField] = useState<string | null>(null)
  const [hasChanges, setHasChanges] = useState(false)
  const [draftTitle, setEditTitle] = useState(event.title)
  const [draftDate, setEditDate] = useState('')
  const [draftEndDate, setEditEndDate] = useState('')
  const [draftTime, setEditTime] = useState('')
  const [draftEndTime, setEditEndTime] = useState('')
  const [draftLocation, setEditLocation] = useState(event.location || '')
  const selectedPlaceRef = useRef<Place | undefined>(undefined)
  const draftVersionRef = useRef<{
    id: string
    clickedId: string
    version: string | undefined
    masterVersion: string | undefined
  } | null>(null)
  const savingRef = useRef(false)
  const [draftDescription, setEditDescription] = useState(event.description || '')
  // An idle preview follows the shared event. Keep all draft fields together
  // across the blur between two inline edits.
  const editing = !!editingField || hasChanges
  const editTitle = editing ? draftTitle : event.title
  const editDate = editing ? draftDate : ''
  const editEndDate = editing ? draftEndDate : ''
  const editTime = editing ? draftTime : ''
  const editEndTime = editing ? draftEndTime : ''
  const editLocation = editing ? draftLocation : event.location || ''
  const editDescription = editing ? draftDescription : event.description || ''
  // Opening the time editor seeds the fields from the event, so their values
  // alone can't tell a deliberate time edit from one that was only opened.
  const [timeTouched, setTimeTouched] = useState(false)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [showRecurrenceDialog, setShowRecurrenceDialog] = useState(false)
  const [pendingUpdates, setPendingUpdates] = useState<Partial<CalendarEvent> | null>(null)

  const getEventDate = (): string => {
    if (editDate) return formatDisplayDate(parseISO(editDate), dateFormatPattern)
    const iso = (isTask && occurrence.dueDate) || effectiveStart
    return formatDisplayDate(parseISO(editValues(event, iso).day), dateFormatPattern)
  }

  const getEventTime = (): string => {
    if (isTask) {
      // A generated occurrence has its own due, which can differ from the
      // series' in clock time across a daylight saving change.
      const due = occurrence.dueDate ?? event.dueDate
      if (!due) {
        return t('modals.eventPreview.noDueDate')
      }
      // For tasks with an actual time (not midnight), show the time
      if (hasDueTime(event)) {
        return formatEventTime(due, event.timezone, timeFormat)
      }
      // For all-day tasks or tasks with no specific time
      return formatDisplayDate(parseISO(due), dateFormatPattern)
    }
    if (event.isAllDay) {
      return t('modals.eventPreview.allDay')
    }
    if (editTime) {
      // The draft is device-frame 'HH:mm' already — never run it through the
      // event's timezone.
      const fmt = (t: string) => formatTime(`2000-01-01T${t}:00`, timeFormat)
      return `${fmt(editTime)} - ${fmt(editEndTime || editTime)}`
    }
    if (isMultiDay) {
      return `${formatEventTime(event.originalStart || event.start, event.timezone, timeFormat)} - ${formatEventTime(event.originalEnd || event.end, event.timezone, timeFormat)}`
    }
    return `${formatEventTime(effectiveStart, event.timezone, timeFormat)} - ${formatEventTime(effectiveEnd, event.timezone, timeFormat)}`
  }

  const startEditing = (field: string): void => {
    if (savingRef.current || (field === 'location' && isReadOnlyCalendar)) return
    if (!isWriter()) {
      void editEventHere(event).then((ok) => {
        if (ok) startEditing(field)
      })
      return
    }
    if (!editing) {
      const current = useCalendarStore.getState().events.find((item) => item.id === event.id)
      if (!current || eventVersion(current) !== eventVersion(event)) {
        eventChanged()
        return
      }
      draftVersionRef.current = {
        id: event.id,
        clickedId: clickedEventId,
        version: eventVersion(current),
        masterVersion: originalEventId
          ? eventVersion(
              useCalendarStore.getState().events.find((item) => item.id === originalEventId)
            )
          : undefined,
      }
      selectedPlaceRef.current = undefined
      setEditTitle(event.title)
      setEditDescription(event.description || '')
      setEditLocation(event.location || '')
      setEditDate('')
      setEditEndDate('')
      setEditTime('')
      setEditEndTime('')
      setTimeTouched(false)
    }
    setEditingField(field)
    // Only initialise date/time if not already set (empty = not yet opened or cancelled).
    // title/location/description are pre-seeded from useState and kept across field switches.
    const from = editValues(event, (isTask && occurrence.dueDate) || effectiveStart)
    const to = editValues(event, effectiveEnd)
    if (field === 'date' && !editDate) {
      setEditDate(from.day)
    } else if (field === 'endDate' && !editEndDate) {
      setEditEndDate(to.day)
    } else if (field === 'time') {
      if (!editTime) setEditTime(from.time)
      if (!editEndTime && !isTask) setEditEndTime(to.time)
    }
  }

  const target = { event, clickedEventId, occurrence }
  const writers = { saveRecurrenceOverride, updateCalDAVEvent, createCalDAVEvent }

  const draftStillCurrent = (): boolean => {
    const captured = draftVersionRef.current
    const fresh = useCalendarStore.getState()
    const current = fresh.events.find((item) => item.id === event.id)
    const masterVersion = originalEventId
      ? eventVersion(fresh.events.find((item) => item.id === originalEventId))
      : undefined
    if (
      captured &&
      current &&
      captured.id === event.id &&
      captured.clickedId === clickedEventId &&
      captured.version === eventVersion(current) &&
      captured.masterVersion === masterVersion &&
      !fresh.calendars.find((calendar) => calendar.id === current.calendarId)?.readOnly
    )
      return true
    cancelEditingRef.current()
    eventChanged()
    return false
  }

  const saveChanges = async (): Promise<void> => {
    if (savingRef.current) return
    if (!isWriter() && !(await editEventHere(event))) return
    if (!draftStillCurrent()) return
    const updates = buildEventUpdates(event, occurrence, {
      title: editTitle,
      location: editLocation,
      description: editDescription,
      date: editDate || undefined,
      time: editTime || undefined,
      endDate: editEndDate || undefined,
      endTime: editEndTime || undefined,
      timeTouched,
    })
    if (!updates) {
      showToast(t('modals.eventPreview.endMustBeAfterStart'))
      return
    }

    if (editNeedsScope(event, clickedEventId)) {
      setPendingUpdates(updates)
      setShowRecurrenceDialog(true)
      return
    }

    const done = (): void => {
      selectedPlaceRef.current = undefined
      draftVersionRef.current = null
      setHasChanges(false)
      setEditingField(null)
    }
    savingRef.current = true
    try {
      const saving = saveEventEdit(target, updates, undefined, writers, selectedPlaceRef.current)
      // A single event is in the store already; only an override write can fail.
      if (!(event.recurrenceId && originalEventId)) done()
      const { error } = await saving
      if (error) showToast(error)
      else done()
    } finally {
      savingRef.current = false
    }
  }

  const handleRecurrenceDialogConfirm = async (mode: RecurrenceEditMode): Promise<void> => {
    if (savingRef.current || !pendingUpdates || (!isWriter() && !(await editEventHere(event))))
      return
    if (!draftStillCurrent()) {
      setPendingUpdates(null)
      setShowRecurrenceDialog(false)
      return
    }
    savingRef.current = true
    try {
      const { error } = await saveEventEdit(
        target,
        pendingUpdates,
        mode,
        writers,
        selectedPlaceRef.current
      )
      if (error) {
        showToast(error)
        return
      }
      selectedPlaceRef.current = undefined
      draftVersionRef.current = null
      setPendingUpdates(null)
      setShowRecurrenceDialog(false)
      setHasChanges(false)
      setEditingField(null)
      closePreview()
    } finally {
      savingRef.current = false
    }
  }

  const cancelEditing = useCallback(() => {
    selectedPlaceRef.current = undefined
    draftVersionRef.current = null
    setEditTitle(event.title)
    setEditDate('')
    setEditEndDate('')
    setEditTime('')
    setEditEndTime('')
    setTimeTouched(false)
    setEditLocation(event.location || '')
    setEditDescription(event.description || '')
    setEditingField(null)
    setHasChanges(false)
  }, [event.title, event.location, event.description])

  const cancelEditingRef = useRef(cancelEditing)
  useEffect(() => {
    cancelEditingRef.current = cancelEditing
  }, [cancelEditing])

  const saveChangesRef = useRef(saveChanges)
  useEffect(() => {
    saveChangesRef.current = saveChanges
  })

  // Escape cancels an in-progress field edit, otherwise dismisses the popup.
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (editingField || hasChanges) {
        cancelEditingRef.current()
      } else {
        animateClose()
      }
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [editingField, hasChanges, animateClose])

  const handleFieldChange = (field: string, value: string): void => {
    setHasChanges(true)
    if (field === 'title') {
      setEditTitle(value)
    } else if (field === 'date') {
      if (!isTask) {
        // Shift the end date by the same number of days the start date moved,
        // preserving the event's span so a multi-day/overnight event doesn't
        // end up with start > end (issue #44).
        const oldStartDate = editDate || editValues(event, effectiveStart).day
        const oldEndDate = editEndDate || editValues(event, effectiveEnd).day
        const dayDelta = daysBetween(oldStartDate, value)
        setEditEndDate(addDays(oldEndDate, dayDelta))
      }
      setEditDate(value)
    } else if (field === 'endDate') {
      setEditEndDate(value)
    } else if (field === 'time') {
      setTimeTouched(true)
      // Issue #60: preserve the existing event duration. Compute the
      // (endTime - startTime) delta in minutes and apply it to the new start.
      // Falls back to defaultDuration from settings when the existing duration
      // is non-positive (e.g. a corrupt / freshly-loaded event with no end yet).
      // Tasks use dueTime only; we guard on `!isTask` so we never auto-shift
      // task due-times (a task has a single time, not a range).
      if (value !== editTime && !isTask) {
        const startDate = editDate || editValues(event, effectiveStart).day
        const endDate = editEndDate || editValues(event, effectiveEnd).day
        const oldStart = new Date(`${startDate}T${editTime || '00:00'}:00`)
        const oldEnd = new Date(`${endDate}T${editEndTime || editTime || '00:00'}:00`)
        const oldDuration = (oldEnd.getTime() - oldStart.getTime()) / 60000
        // An all-day span (00:00 to the next midnight) says nothing about how
        // long the event lasts once it has a time.
        const minutes = oldDuration > 0 && !event.isAllDay ? oldDuration : defaultDuration
        const newEndInstant = new Date(`${startDate}T${value}:00`)
        newEndInstant.setTime(newEndInstant.getTime() + minutes * 60000)
        setEditEndDate(format(newEndInstant, 'yyyy-MM-dd'))
        setEditEndTime(format(newEndInstant, 'HH:mm'))
      }
      setEditTime(value)
    } else if (field === 'endTime') {
      setTimeTouched(true)
      setEditEndTime(value)
    } else if (field === 'location') {
      selectedPlaceRef.current = undefined
      setEditLocation(value)
    } else if (field === 'description') {
      setEditDescription(value)
    }
  }

  const handleOpen = (): void => {
    closePreview()
    // Pass the clicked occurrence id (for recurring instances this is
    // `masterId-<ISO>`, otherwise the plain event id) so the editor can tell
    // which occurrence is being edited. Passing the master id here would make
    // "This event only" / "This and following events" silently edit the whole
    // series.
    openModal(undefined, undefined, clickedEventId)
  }

  const handleOpenSubtask = (taskId: string): void => {
    closePreview()
    openModal(undefined, undefined, taskId, 'task')
  }

  const isRecurring =
    !event.recurrenceId && (!!event.recurrence || !!event.rruleString || !!originalEventId)

  // Purely a compose shortcut — sending mail records no state on the event.
  // Anything else would imply a scheduling lifecycle Calino doesn't have.
  const mailto = useMemo(
    () =>
      buildMailtoUri(event, event.attendees ?? [], event.organizer, {
        use24Hour: timeFormat !== '12h',
        selfEmail: event.organizer?.email,
      }),
    [event, timeFormat]
  )

  const handleEmailAttendees = (): void => {
    if (mailto) window.location.href = mailto.uri
  }

  const handleDelete = async (): Promise<void> => {
    if (!isWriter() && !(await editEventHere(event))) return
    if (event.recurrenceId) {
      await performDelete('this')
      return
    }
    if (isRecurring) {
      setShowDeleteDialog(true)
      return
    }
    // Undo, same as the other delete entry points (EventCard, EventModal) —
    // this path used to delete outright with no way back.
    const idToDelete = originalEventId || event.id
    const eventToDelete =
      useCalendarStore.getState().events.find((e) => e.id === idToDelete) ?? event
    deleteEventWithUndo({
      event: eventToDelete,
      deleteEvent,
      addEvent,
      createCalDAVEvent,
      deleteCalDAVEvent,
    })
    closePreview()
  }

  const performDelete = async (mode: RecurrenceEditMode): Promise<void> => {
    const ok = await deleteRecurringOccurrence({
      mode,
      clickedEventId,
      originalEventId,
      events: useCalendarStore.getState().events,
      saveRecurrenceOverride,
      deleteEvent,
      addEvent,
      createCalDAVEvent,
      deleteCalDAVEvent,
    })
    if (!ok) return
    closePreview()
    setShowDeleteDialog(false)
  }

  // On mobile the popup is a full-width bottom sheet, so the click point is
  // irrelevant — CSS pins it and these coordinates are left unset.
  const adjustedPosition = (() => {
    if (isMobile) return null
    const popupWidth = 320
    const popupHeight = 420
    const padding = 10
    let { x, y } = position

    if (x + popupWidth + padding > window.innerWidth) {
      x = window.innerWidth - popupWidth - padding
    }
    if (y + popupHeight + padding > window.innerHeight) {
      y = window.innerHeight - popupHeight - padding
    }

    return { x: Math.max(padding, x), y: Math.max(padding, y) }
  })()

  // A right-click elsewhere on the calendar opens a context menu, so the
  // preview steps aside. Events raised from *inside* the popup are not that:
  // on Android a long-press (and the double-tap selection callout) fires
  // `contextmenu`, so selecting a word in the sheet was dismissing it.
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent): void => {
      if (popupRef.current?.contains(e.target as Node)) return
      if (
        e.target instanceof Element &&
        e.target.closest('[data-component="location-picker-options"]')
      )
        return
      closePreview()
    }
    document.addEventListener('contextmenu', handleContextMenu)
    return () => document.removeEventListener('contextmenu', handleContextMenu)
  }, [closePreview])

  const renderTitle = (): JSX.Element => {
    if (editingField === 'title') {
      return (
        <input
          type="text"
          value={editTitle}
          onChange={(e) => handleFieldChange('title', e.target.value)}
          onBlur={() => setEditingField(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              saveChanges()
            }
          }}
          className={styles.titleInput}
          autoFocus
        />
      )
    }
    return (
      <span className={styles.title} onClick={() => startEditing('title')}>
        {editTitle}
      </span>
    )
  }

  const renderDate = (): JSX.Element => {
    if (editingField === 'date') {
      return (
        <input
          type="date"
          value={editDate}
          onChange={(e) => handleFieldChange('date', e.target.value)}
          onBlur={() => setEditingField(null)}
          className={styles.inlineInput}
          autoFocus
        />
      )
    }
    if (editingField === 'endDate') {
      return (
        <>
          <span
            onClick={(e) => {
              e.stopPropagation()
              startEditing('date')
            }}
          >
            {formatDisplayDate(instantFor(event.originalStart || event.start), dateFormatPattern)}
          </span>
          <span> - </span>
          <input
            type="date"
            value={editEndDate}
            onChange={(e) => handleFieldChange('endDate', e.target.value)}
            onBlur={() => setEditingField(null)}
            className={styles.inlineInput}
            autoFocus
          />
        </>
      )
    }
    if (isMultiDay) {
      const startDisplay = formatDisplayDate(
        instantFor(event.originalStart || event.start),
        dateFormatPattern
      )
      const endDisplay = formatDisplayDate(
        instantFor(event.originalEnd || event.end),
        dateFormatPattern
      )
      return (
        <>
          <span
            onClick={(e) => {
              e.stopPropagation()
              startEditing('date')
            }}
          >
            {startDisplay}
          </span>
          <span> - </span>
          <span
            onClick={(e) => {
              e.stopPropagation()
              // A task has one date to edit, its due date.
              startEditing(isTask ? 'date' : 'endDate')
            }}
          >
            {endDisplay}
          </span>
        </>
      )
    }
    return <span onClick={() => startEditing('date')}>{getEventDate()}</span>
  }

  const renderTime = (): JSX.Element => {
    if (editingField === 'time') {
      return (
        <div
          className={styles.inlineTimeInputs}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) {
              setEditingField(null)
            }
          }}
          onKeyDown={(e) => {
            // TimeInput blurs itself on Enter (committing the draft), which
            // doesn't reach the backdrop's save-on-outside-click path — save
            // explicitly here so Enter behaves the same as it does for every
            // other field in this popup. The commit lands in state only after
            // this handler returns, so save from the next render's closure
            // rather than this one, or the typed time is lost (issue #190).
            if (e.key === 'Enter') {
              setTimeout(() => void saveChangesRef.current(), 0)
            }
          }}
        >
          <TimeField
            value={editTime}
            timeFormat={timeFormat}
            onChange={(value) => handleFieldChange('time', value)}
            className={styles.inlineInput}
            dataComponent="event-preview-start-time"
            ariaLabel={t('modals.eventForm.startTime')}
            autoFocus
          />
          {!isTask && (
            <>
              <span>-</span>
              <TimeField
                value={editEndTime}
                timeFormat={timeFormat}
                onChange={(value) => handleFieldChange('endTime', value)}
                className={styles.inlineInput}
                dataComponent="event-preview-end-time"
                ariaLabel={t('modals.eventForm.endTime')}
              />
            </>
          )}
        </div>
      )
    }
    return <span onClick={() => startEditing('time')}>{getEventTime()}</span>
  }

  const renderLocation = (): JSX.Element | null => {
    if (editingField === 'location') {
      return (
        <LocationPicker
          value={editLocation}
          events={events}
          onChange={(value, place) => {
            handleFieldChange('location', value)
            selectedPlaceRef.current = place
          }}
          inputClassName={styles.inlineInput}
          ariaLabel={t('modals.eventPreview.editLocation')}
          placeholder={t('modals.eventModal.addLocationPlaceholder')}
          data-component="event-preview-location-input"
          autoFocus
          preview
          onBlur={() => setEditingField(null)}
          onEnter={() => void saveChangesRef.current()}
        />
      )
    }
    if (editLocation) {
      return <span className={styles.location}>{editLocation}</span>
    }
    return (
      <span className={styles.locationPlaceholder}>
        {t('modals.eventModal.addLocationPlaceholder')}
      </span>
    )
  }

  const renderDescription = (): JSX.Element | null => {
    if (editingField === 'description') {
      return (
        <textarea
          value={editDescription}
          onChange={(e) => handleFieldChange('description', e.target.value)}
          onBlur={() => setEditingField(null)}
          className={styles.descriptionInput}
          rows={3}
          autoFocus
        />
      )
    }
    if (editDescription) {
      return (
        <div className={styles.descriptionText} onClick={() => startEditing('description')}>
          <MarkdownView text={editDescription} />
        </div>
      )
    }
    return (
      <div className={styles.addDescription} onClick={() => startEditing('description')}>
        {t('modals.eventModal.addDescription')}
      </div>
    )
  }

  const getReminderLabel = (): string | null => {
    if (calendarMutesReminders(calendars.find((calendar) => calendar.id === event.calendarId))) {
      return null
    }
    if (!event.reminders || event.reminders.length === 0) return null
    const minutes = event.reminders[0]?.minutesBefore
    if (minutes === undefined) return null
    if (minutes === 0) return t('modals.eventPreview.reminderAtTimeOfEvent')
    if (minutes % 1440 === 0)
      return t('modals.eventPreview.reminderDaysBefore', { count: minutes / 1440 })
    if (minutes % 60 === 0)
      return t('modals.eventPreview.reminderHoursBefore', { count: minutes / 60 })
    return t('modals.eventPreview.reminderMinutesBefore', { count: minutes })
  }

  const reminderLabel = getReminderLabel()

  // Decorative keyword icon for the popup header (uses live-edited title).
  const backgroundId = showEventIcons ? matchEventBackground(editTitle || event.location) : null

  return (
    <>
      {createPortal(
        <>
          {/* Backdrop — closes popup, blocks clicks behind */}
          {!showDeleteDialog && !showRecurrenceDialog && (
            <div
              className={styles.backdrop}
              data-sheet={isMobile ? '' : undefined}
              onClick={() => {
                // A blur (e.g. from clicking away from a time <input>) may have
                // already cleared editingField by the time this click fires, so
                // check hasChanges too — otherwise an edited-but-unsaved field
                // gets silently discarded instead of saved (issue: time-only
                // edits not persisting).
                if (hasChanges) {
                  saveChanges()
                } else if (editingField) {
                  cancelEditingRef.current()
                } else {
                  animateClose()
                }
              }}
            />
          )}
          <AnimatePresence>
            {!isClosing && (
              <motion.div
                key="preview-popup"
                ref={popupRef}
                className={styles.popup}
                data-component="event-preview"
                data-tab-busy={editing}
                data-sheet={isMobile ? '' : undefined}
                style={
                  adjustedPosition
                    ? { left: adjustedPosition.x, top: adjustedPosition.y }
                    : { y: sheetY }
                }
                initial={
                  prefersReducedMotion || isMobile ? false : { opacity: 0, scale: 0.95, y: -10 }
                }
                animate={isMobile ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                exit={
                  prefersReducedMotion || isMobile
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.95, y: -10 }
                }
                transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
              >
                <div
                  className={styles.header}
                  data-has-background={backgroundId ? '' : undefined}
                  style={{ ['--event-color' as string]: event.color || '#4285F4' }}
                >
                  {/* Inside the header, not above it, so the header's tint runs all the
              way to the sheet's top edge instead of leaving an untinted strip. */}
                  {isMobile && <div className={styles.dragHandle} aria-hidden="true" />}
                  {backgroundId && (
                    <EventBackground id={backgroundId} className={styles.keywordBackground} />
                  )}
                  <div className={styles.titleRow}>
                    <div
                      className={styles.colorDot}
                      style={{ backgroundColor: event.color || '#4285F4' }}
                    />
                    {renderTitle()}
                  </div>
                  <button
                    className={styles.closeBtn}
                    onClick={animateClose}
                    aria-label={t('common:actions.close')}
                  >
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path
                        d="M12 4L4 12M4 4L12 12"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>

                <div className={styles.content} ref={scrollRef}>
                  {isTask && currentTask.taskStatus === 'CANCELLED' && (
                    <button
                      className={styles.taskCompletion}
                      disabled={isReadOnlyCalendar}
                      onClick={(e) => void handleTaskCompletion(currentTask, e.currentTarget)}
                    >
                      ⊘ {t('ui.task.cancelled')} · {t('ui.task.reopen')}
                    </button>
                  )}
                  {isTask && currentTask.taskStatus !== 'CANCELLED' && (
                    <label
                      className={styles.taskCompletion}
                      data-component="task-preview-completion"
                    >
                      <input
                        type="checkbox"
                        checked={taskCompleted}
                        disabled={isReadOnlyCalendar}
                        onChange={(e) => void handleTaskCompletion(currentTask, e.currentTarget)}
                        aria-label={
                          taskCompleted
                            ? t('modals.eventPreview.markIncomplete', { title: currentTask.title })
                            : t('modals.eventPreview.markComplete', { title: currentTask.title })
                        }
                      />
                      <span>
                        {taskCompleted
                          ? t('modals.eventPreview.completed')
                          : t('modals.eventPreview.markCompleteShort')}
                      </span>
                    </label>
                  )}
                  {isTask && parentTask && (
                    <div className={styles.taskRelationship} data-component="task-preview-parent">
                      <span aria-hidden="true">↳</span>
                      <span>{t('modals.eventPreview.subtaskOf', { title: parentTask.title })}</span>
                    </div>
                  )}
                  {isTask && directSubtasks.length > 0 && (
                    <div className={styles.previewSubtasks} data-component="task-preview-subtasks">
                      <div className={styles.previewSubtasksLabel}>
                        {t('modals.eventPreview.subtasks')}
                      </div>
                      {directSubtasks.map((subtask) => (
                        <div className={styles.previewSubtaskRow} key={subtask.id}>
                          <input
                            type="checkbox"
                            data-component="task-preview-subtask-checkbox"
                            checked={Boolean(subtask.completed)}
                            disabled={
                              calendars.find((calendar) => calendar.id === subtask.calendarId)
                                ?.readOnly === true
                            }
                            onChange={(e) => void handleTaskCompletion(subtask, e.currentTarget)}
                            aria-label={
                              subtask.completed
                                ? t('modals.eventPreview.markIncomplete', { title: subtask.title })
                                : t('modals.eventPreview.markComplete', { title: subtask.title })
                            }
                          />
                          <button
                            type="button"
                            className={styles.previewSubtaskTitle}
                            onClick={() => handleOpenSubtask(subtask.id)}
                          >
                            {subtask.title}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className={styles.field}>
                    <svg
                      aria-hidden="true"
                      className={styles.icon}
                      width="14"
                      height="14"
                      viewBox="0 0 14 14"
                      fill="none"
                    >
                      <rect
                        x="2"
                        y="3.5"
                        width="10"
                        height="9"
                        rx="1"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      />
                      <path d="M2 6.5H12" stroke="currentColor" strokeWidth="1.2" />
                      <path
                        d="M5 1.5V3.5M9 1.5V3.5"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                      />
                    </svg>
                    {renderDate()}
                    {(event.recurrence || event.rruleString) && (
                      <span className={styles.recurringIcon} data-tooltip={recurrenceDescription}>
                        <RecurringIcon />
                      </span>
                    )}
                  </div>

                  <div
                    className={styles.field}
                    onClick={() => startEditing('time')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        startEditing('time')
                      }
                    }}
                    aria-label={t('modals.eventPreview.editTime')}
                  >
                    <svg
                      aria-hidden="true"
                      className={styles.icon}
                      width="14"
                      height="14"
                      viewBox="0 0 14 14"
                      fill="none"
                    >
                      <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2" />
                      <path
                        d="M7 4V7L9 9"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                      />
                    </svg>
                    {renderTime()}
                    {/* Times above are shown in the device zone. An event
                        anchored elsewhere says so, matching the badge
                        EventCard already renders in the grid. */}
                    {event.timezone && event.timezone !== homeTimezone() && (
                      <span className={styles.tzBadge}>{event.timezone}</span>
                    )}
                  </div>

                  {(editLocation || event.location || !isReadOnlyCalendar) && (
                    <div className={styles.field}>
                      <div
                        className={styles.locationEditTarget}
                        onClick={
                          editingField !== 'location' && !isReadOnlyCalendar
                            ? () => startEditing('location')
                            : undefined
                        }
                        role={
                          editingField !== 'location' && !isReadOnlyCalendar ? 'button' : undefined
                        }
                        tabIndex={
                          editingField !== 'location' && !isReadOnlyCalendar ? 0 : undefined
                        }
                        onKeyDown={(e) => {
                          if (
                            editingField !== 'location' &&
                            !isReadOnlyCalendar &&
                            (e.key === 'Enter' || e.key === ' ')
                          ) {
                            e.preventDefault()
                            startEditing('location')
                          }
                        }}
                        aria-label={
                          editingField !== 'location' && !isReadOnlyCalendar
                            ? t('modals.eventPreview.editLocation')
                            : undefined
                        }
                      >
                        <svg
                          aria-hidden="true"
                          className={styles.icon}
                          width="14"
                          height="14"
                          viewBox="0 0 14 14"
                          fill="none"
                        >
                          {/* The pin is drawn 13 units tall from y=0, so its stroke
                            painted above the viewBox and the browser clipped the
                            dome flat. Scaled about the centre and nudged down to
                            sit inside; strokeWidth is pre-divided by the scale so
                            the line still renders at 1.2. */}
                          <g transform="matrix(0.86 0 0 0.86 0.98 1.33)">
                            <path
                              d="M7 6.5C8.10457 6.5 9 5.60457 9 4.5C9 3.39543 8.10457 2.5 7 2.5C5.89543 2.5 5 3.39543 5 4.5C5 5.60457 5.89543 6.5 7 6.5Z"
                              stroke="currentColor"
                              strokeWidth="1.4"
                            />
                            <path
                              d="M7 13C7 13 12 8.5 12 4.5C12 2.019 10.104 0 7 0C3.896 0 2 2.019 2 4.5C2 8.5 7 13 7 13Z"
                              stroke="currentColor"
                              strokeWidth="1.4"
                            />
                          </g>
                        </svg>
                        {renderLocation()}
                      </div>
                      {editLocation && editingField !== 'location' && (
                        <LocationLink
                          location={editLocation}
                          className={styles.locationMapLink}
                          iconOnly
                        />
                      )}
                    </div>
                  )}

                  {!editing && <LocationMapPreview event={event} />}

                  {event.travelDuration !== undefined && event.travelDuration > 0 && (
                    <div className={styles.field}>
                      <svg
                        aria-hidden="true"
                        className={styles.icon}
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <path
                          d="M1 10L4 7L6 9L13 2"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M10 2H13V5"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>
                        {t('modals.eventPreview.minTravel', {
                          count: Math.round(event.travelDuration),
                        })}
                      </span>
                    </div>
                  )}

                  {reminderLabel && (
                    <div className={styles.field}>
                      <svg
                        aria-hidden="true"
                        className={styles.icon}
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <path
                          d="M7 1.5C4.51472 1.5 2.5 3.51472 2.5 6C2.5 8.48528 4.51472 10.5 7 10.5C9.48528 10.5 11.5 8.48528 11.5 6C11.5 3.51472 9.48528 1.5 7 1.5Z"
                          stroke="currentColor"
                          strokeWidth="1.2"
                        />
                        <path
                          d="M7 3V6L9 8"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>{reminderLabel}</span>
                    </div>
                  )}

                  {isTask && event.priority !== undefined && event.priority > 0 && (
                    <div className={styles.field}>
                      <svg
                        aria-hidden="true"
                        className={styles.icon}
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <path
                          d="M7 2.5V8"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                        <path
                          d="M7 11H7.01"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span>{t('modals.eventPreview.priority', { priority: event.priority })}</span>
                    </div>
                  )}

                  {isTask && event.completed && (
                    <div className={styles.field}>
                      <svg
                        aria-hidden="true"
                        className={styles.icon}
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2" />
                        <path
                          d="M4 7L6 9L10 5"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>{t('modals.eventPreview.completed')}</span>
                    </div>
                  )}

                  <div className={styles.description}>
                    <div className={styles.descriptionLabel}>
                      {t('modals.eventPreview.description')}
                    </div>
                    {renderDescription()}
                  </div>
                </div>

                <div className={styles.footer} data-preview-footer>
                  {hasChanges && (
                    <button
                      className={styles.saveBtn}
                      onMouseDown={(e) => {
                        // Collapsing the textarea on blur moves Save before mouseup.
                        // Time inputs still need blur to commit their values.
                        if (editingField === 'description' || editingField === 'location')
                          e.preventDefault()
                      }}
                      onClick={saveChanges}
                      aria-label={t('modals.eventPreview.saveChanges')}
                    >
                      <svg
                        aria-hidden="true"
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <path
                          d="M2 7L5.5 10.5L12 4"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                  <button className={styles.openBtn} onClick={handleOpen}>
                    {isTask
                      ? t('modals.eventPreview.openTask')
                      : t('modals.eventPreview.openEvent')}
                  </button>
                  {mailto && (
                    <button
                      className={styles.exportBtn}
                      onClick={handleEmailAttendees}
                      aria-label={t('modals.eventPreview.emailAttendeesCount', {
                        count: mailto.recipients.length,
                      })}
                      title={t('modals.eventPreview.emailAttendees')}
                      data-component="email-attendees-btn"
                      data-mailto={mailto.uri}
                    >
                      <svg
                        aria-hidden="true"
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <rect
                          x="1.5"
                          y="3"
                          width="11"
                          height="8"
                          rx="1"
                          stroke="currentColor"
                          strokeWidth="1.2"
                        />
                        <path
                          d="M1.5 4L7 8L12.5 4"
                          stroke="currentColor"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                  <button
                    className={styles.deleteBtn}
                    onClick={handleDelete}
                    aria-label={t('modals.eventPreview.delete')}
                  >
                    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <path
                        d="M2 4H12M5 4V2H9V4M4 4V12H10V4"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>,
        document.body
      )}
      {createPortal(
        <DeleteDialog
          key="delete-dialog"
          isOpen={showDeleteDialog}
          isTask={isTask}
          onClose={() => setShowDeleteDialog(false)}
          onConfirm={(mode) => {
            performDelete(mode)
          }}
        />,
        document.body
      )}
      {createPortal(
        <RecurrenceDialog
          key="recurrence-dialog"
          isOpen={showRecurrenceDialog}
          isTask={isTask}
          onClose={() => {
            setShowRecurrenceDialog(false)
            setPendingUpdates(null)
          }}
          onConfirm={handleRecurrenceDialogConfirm}
        />,
        document.body
      )}
    </>
  )
}
