import { celebrateTask, completionFeedback } from '../lib/taskFeedback'
import { statusOf, taskStatusPatch, type TaskStatus } from '@/lib/taskStatus'
import type { JSX } from 'react'
import { isWriter, subscribeTab, trackTabWork } from '@/lib/tabSession'
import { useTabWriter } from '@/hooks/useTabWriter'
import { TabDraft } from '@/components/TabHandover'
import { useState, useMemo, useEffect, useEffectEvent, useRef, useCallback, useId } from 'react'
import { motion } from 'framer-motion'
import { format, parseISO } from 'date-fns'
import { useTranslation } from 'react-i18next'
import {
  pad2,
  isInstantString,
  toEventInstant,
  formatDisplayDate,
  formatInZone,
  parseWallClock,
  zonedDayKey,
} from '@/lib/datetime'
import { formatHome, homeDayKey, homeTimezone, useHomeTimezone } from '@/lib/homeTimezone'
import { createUuid } from '@/lib/uuid'
import { calendarMutesReminders, eventVersion, useCalendarStore } from '@/store/calendarStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { showToast } from '@/lib/toast'
import { safeCalDAVUpdate } from '@/lib/caldavHelpers'
import { buildRRuleString } from '@/lib/recurrence'
import { taskDayRange } from '@/lib/weekTasks'
import { hasRecurrenceChanged } from '@/lib/recurrenceComparison'
import { findEventById } from '@/lib/events'
import { buildMasterTruncation } from '@/lib/recurrenceSplit'
import { deleteRecurringOccurrence, getOccurrenceStart } from '@/lib/recurrenceDelete'
import type {
  CalendarEvent,
  CalendarAttachment,
  CalendarAttendee,
  CalendarOrganizer,
  RecurrenceRule,
  TaskPriority,
  Reminder,
  RecurrenceEditMode,
} from '@/types'
import { putAttachments, getAttachments, deleteAttachments } from '@/lib/attachmentStore'
import { TaskFormFields } from './TaskFormFields'
import { OverlapHint } from './OverlapHint'
import { EventFormFields } from './EventFormFields'
import { LocationPicker } from './LocationPicker'
import { useLocationSettingsStore, type EventPlace } from '@/store/locationSettingsStore'
import type { Place } from '../lib/onlineLocations'
import { RecurrenceDialog } from './RecurrenceDialog'
import { DeleteDialog } from './DeleteDialog'
import { UnsavedChangesDialog } from './UnsavedChangesDialog'
import { getInitialFormState, addMinutesToTimeStr } from './eventModalState'
import { organizerForSave } from '../lib/defaultOrganizer'
import { getAccountById } from '@/features/caldav/sync/accountStorage'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useSheetSwipeDismiss } from '@/hooks/useSheetSwipeDismiss'
import { parseNaturalLanguage } from '@/features/nlp'
import type { NLPParseResult } from '@/features/nlp'
import { useSmartDefaultsStore } from '@/store/smartDefaultsStore'
import { useSettingsStore } from '@/store/settingsStore'
import { exportSingleEventIcs } from '@/lib/icsExport'
import { buildMailtoUri } from '@/lib/mailtoInvite'
import { getDirectSubtasks, getVisibleTaskDescendants } from '@/lib/taskTree'
import { nextSubtaskSortOrder } from '@/lib/taskSortOrder'
import { completeTaskAndSync } from '@/lib/taskCompletion'
import { useTaskCollapse } from '../hooks/useTaskCollapse'

import styles from './EventModal.module.css'

/** A home-zone wall clock written in the frame a stored item uses. */
function homeWallInFrame(master: CalendarEvent, wall: string): string {
  const instant = toEventInstant(wall, undefined)
  if (master.timezone) {
    return formatInZone(instant, master.timezone, "yyyy-MM-dd'T'HH:mm:ss")
  }
  return isInstantString(master.dueDate ?? master.start) ? instant.toISOString() : wall
}

/** A stored occurrence value (Z, TZID wall clock, or floating) in the master's frame. */
function storedInMasterFrame(master: CalendarEvent, value: string): string {
  const instant = toEventInstant(value, master.timezone)
  if (master.timezone) {
    return formatInZone(instant, master.timezone, "yyyy-MM-dd'T'HH:mm:ss")
  }
  return isInstantString(master.dueDate ?? master.start)
    ? instant.toISOString()
    : formatInZone(instant, homeTimezone(), "yyyy-MM-dd'T'HH:mm:ss")
}

/**
 * Run the server writes a save left behind, after the modal has closed.
 *
 * Sequential because order matters within one save (a series split truncates
 * the master before creating the new series), and swallowing here because each
 * write already reports itself — a toast, a queued pending change, and
 * `syncStatus: 'failed'` on the event. There is no component left to tell.
 */
async function runNetworkWrites(writes: Array<() => Promise<void>>): Promise<void> {
  for (const write of writes) {
    try {
      await write()
    } catch {
      // Already surfaced by the CalDAV layer; keep going so one failed write
      // doesn't strand the ones behind it.
    }
  }
}

export function EventModal(): JSX.Element | null {
  const { t } = useTranslation(['calendar', 'common'])
  const homeZone = useHomeTimezone()
  const overlapSuggestions = useSettingsStore(s => s.overlapSuggestions)
  const isModalOpen = useCalendarStore((state) => state.isModalOpen)
  const selectedEventId = useCalendarStore((state) => state.selectedEventId)
  const selectedDate = useCalendarStore((state) => state.selectedDate)
  const selectedEndDate = useCalendarStore((state) => state.selectedEndDate)
  const initialTitle = useCalendarStore((state) => state.initialTitle)
  const initialCalendarId = useCalendarStore((state) => state.initialCalendarId)
  const initialTaskStartDate = useCalendarStore((state) => state.initialTaskStartDate)
  const subtaskParentId = useCalendarStore((state) => state.subtaskParentId)
  const pendingEventPrefill = useCalendarStore((state) => state.pendingEventPrefill)
  const selectedEventType = useCalendarStore((state) => state.selectedEventType)
  const events = useCalendarStore((state) => state.events)
  const calendars = useCalendarStore((state) => state.calendars)
  const taskCollapse = useTaskCollapse(events)
  const categories = useCalendarStore((state) => state.categories)
  const timeFormat = useSettingsStore((state) => state.timeFormat)
  const defaultDuration = useSettingsStore((state) => state.defaultDuration)
  const defaultReminderMinutes = useSettingsStore((state) => state.defaultReminderMinutes)
  const addEvent = useCalendarStore((state) => state.addEvent)
  const deleteEvent = useCalendarStore((state) => state.deleteEvent)
  const updateEvent = useCalendarStore((state) => state.updateEvent)
  const completeTask = useCalendarStore((state) => state.completeTask)
  const completeTaskOccurrence = useCalendarStore((state) => state.completeTaskOccurrence)
  const completeTaskOccurrenceRolling = useCalendarStore(
    (state) => state.completeTaskOccurrenceRolling
  )
  const getCalendar = useCalendarStore((state) => state.getCalendar)
  const closeModal = useCalendarStore((state) => state.closeModal)
  const openModal = useCalendarStore((state) => state.openModal)
  const [isClosing, setIsClosing] = useState(false)
  // Re-entrancy guard for the save path. Saving is now synchronous up to the
  // close (the CalDAV write is detached — see `saveEvent`), so the unmount
  // normally stops a second submit on its own. This is the trip-wire for the
  // window before that unmount commits: a click already queued in the same
  // tick would otherwise run the whole save again. Deliberately *not* released
  // once a save went through — the ref dies with the component, and re-opening
  // the modal remounts it with a fresh one.
  const isSavingRef = useRef(false)
  const prefersReducedMotion = useReducedMotion()
  const animateClose = useCallback(() => {
    setIsClosing(true)
    setTimeout(
      () => {
        setIsClosing(false)
        closeModal()
      },
      prefersReducedMotion ? 0 : 200
    )
  }, [closeModal, prefersReducedMotion])

  // Swipe-down-to-dismiss plus the matching slide-up entrance, both on one
  // motion value bound to the card's `y`. See the hook for why this owns the
  // raw touch stream instead of using framer's `drag`.
  const isMobile = useIsMobile()
  const dialogRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sheetY = useSheetSwipeDismiss({
    enabled: isMobile,
    open: isModalOpen,
    sheetRef: dialogRef,
    scrollRef,
    onDismiss: closeModal,
    reducedMotion: prefersReducedMotion,
  })

  const {
    createEvent: createCalDAVEvent,
    updateEvent: updateCalDAVEvent,
    saveRecurrenceOverride,
    saveRollingTaskCompletion,
    deleteEvent: deleteCalDAVEvent,
  } = useCalDAV()

  // R2.7 — findEventById, not an exact match: an expanded occurrence's id is
  // the synthetic `${masterId}-${occurrenceKey}`, which matches nothing in the
  // store. An exact lookup made every recurring *task* occurrence look like an
  // untyped event, so the calendar picker offered VEVENT-only calendars.
  const existingEvent = findEventById(events, selectedEventId)
  const requiredCalendarComponent =
    selectedEventType === 'task' || existingEvent?.type === 'task' ? 'VTODO' : 'VEVENT'
  const compatibleCalendars = useMemo(
    () =>
      calendars.filter(
        (calendar) =>
          (!calendar.supportedComponents ||
            calendar.supportedComponents.includes(requiredCalendarComponent)) &&
          !calendar.readOnly
      ),
    [calendars, requiredCalendarComponent]
  )

  const initialState = useMemo(
    () =>
      getInitialFormState(
        isModalOpen,
        selectedEventId,
        selectedDate,
        selectedEndDate,
        events,
        compatibleCalendars,
        categories,
        defaultDuration,
        defaultReminderMinutes
      ),
    [
      isModalOpen,
      selectedEventId,
      selectedDate,
      selectedEndDate,
      events,
      compatibleCalendars,
      categories,
      defaultDuration,
      defaultReminderMinutes,
    ]
  )

  const [title, setTitle] = useState(initialState.title)
  const [description, setDescription] = useState(initialState.description)
  const [location, setLocation] = useState(initialState.location)
  const selectedPlaceRef = useRef<Place | undefined>(undefined)
  const [startDate, setStartDate] = useState(initialState.startDate)
  const [startTime, setStartTime] = useState(initialState.startTime)
  const [endDate, setEndDate] = useState(initialState.endDate)
  const [endTime, setEndTime] = useState(initialState.endTime)
  // #281 — zone the timed fields are typed in. null follows home. Changing it
  // keeps the wall clocks as typed (09:00 stays 09:00, now in the new zone),
  // which is what planning a trip in its local time wants.
  const [formTimezone, setFormTimezone] = useState<string | null>(initialState.timezone)
  const [newEventTimezoneOpen, setNewEventTimezoneOpen] = useState(false)
  const formZone = formTimezone ?? homeZone
  /** Instant of a naive form wall clock, read in the form zone. */
  const parseFormWall = useCallback(
    (naive: string): Date => parseWallClock(naive, formZone),
    [formZone]
  )
  const [isAllDay, setIsAllDay] = useState(initialState.isAllDay)
  const [calendarId, setCalendarId] = useState(initialState.calendarId)
  const [recurring, setRecurring] = useState<boolean>(initialState.recurring)
  const [recurrence, setRecurrence] = useState<RecurrenceRule['frequency']>(initialState.recurrence)
  const [interval, setInterval] = useState<number>(initialState.interval)
  const [byWeekday, setByWeekday] = useState<number[]>(initialState.byWeekday)
  const [byMonthDay, setByMonthDay] = useState<number[]>(initialState.byMonthDay)
  const [byMonth, setByMonth] = useState<number[]>(initialState.byMonth)
  const [byDayOrdinals, setByDayOrdinals] = useState<number[]>(initialState.byDayOrdinals)
  const [endCondition, setEndCondition] = useState<'never' | 'on' | 'after'>(
    initialState.endCondition
  )
  const [endOnDate, setEndOnDate] = useState<string>(initialState.endOnDate)
  const [endAfterCount, setEndAfterCount] = useState<number>(initialState.endAfterCount)
  const [travelDuration, setTravelDuration] = useState<number | undefined>(
    initialState.travelDuration
  )
  const [transparency, setTransparency] = useState<'opaque' | 'transparent'>(
    initialState.transparency
  )
  const [reminders, setReminders] = useState<Reminder[]>(initialState.reminders)
  const [showRecurrenceDialog, setShowRecurrenceDialog] = useState(false)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false)
  const saveButtonRef = useRef<HTMLButtonElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [showDescription, setShowDescription] = useState(!!initialState.description)
  const [attachments, setAttachments] = useState<CalendarAttachment[]>([])
  const [attachmentsReady, setAttachmentsReady] = useState(true)
  const [attachmentsEdited, setAttachmentsEdited] = useState(false)
  const saveAttachments = (id: string): void => {
    const write = attachments.length ? putAttachments(id, attachments) : deleteAttachments(id)
    write.catch(() => showToast(t('errors:toast.attachments.saveLocal')))
  }
  const [relatedTo, setRelatedTo] = useState<string[]>([])
  const [attendees, setAttendees] = useState<CalendarAttendee[]>([])
  const [organizer, setOrganizer] = useState<CalendarOrganizer | undefined>(undefined)
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false)
  const [parentTaskId, setParentTaskId] = useState<string | undefined>(undefined)

  // Smart defaults: track whether the user has manually overridden the
  // calendar or the event length, so learned suggestions only fill fields the
  // user hasn't touched yet.
  const calendarTouchedRef = useRef(false)
  const durationTouchedRef = useRef(false)
  // R2.7 — The due date the form was *seeded* with. For a recurring task the
  // modal is seeded with the clicked occurrence's date, not the series anchor,
  // so an "apply to all" edit that never touched the due field must not write
  // that occurrence date back over the master's DUE (which would drag the whole
  // series forward to whichever occurrence happened to be edited).
  const seededDueDateRef = useRef('')

  const handleEndTimeChange = useCallback((val: string): void => {
    durationTouchedRef.current = true
    setEndTime(val)
  }, [])

  const handleCalendarChange = useCallback((val: string): void => {
    calendarTouchedRef.current = true
    setCalendarId(val)
  }, [])

  // Read once per draft. Rehydrating the shared cache must never replace
  // files the user has added or removed in this form.
  const initialAttachments = useEffectEvent(() => initialState.attachments)
  const reportMissingFile = useEffectEvent(() =>
    showToast(t('errors:toast.attachments.unavailable'))
  )
  useEffect(() => {
    const fallback = isModalOpen ? initialAttachments() : []
    setAttachments(fallback)
    setAttachmentsEdited(false)
    // An empty href stands for a file whose bytes are only in IndexedDB.
    // Never let an early save replace those bytes with the placeholder.
    const needsFiles = fallback.some((file) => !file.href)
    setAttachmentsReady(!needsFiles)
    if (!needsFiles || !selectedEventId) return
    const id =
      findEventById(useCalendarStore.getState().events, selectedEventId)?.id ?? selectedEventId
    let cancelled = false
    void trackTabWork(getAttachments(id))
      .then((loaded) => {
        if (cancelled) return
        const files = fallback.map((file, i) => (file.href ? file : (loaded[i] ?? file)))
        if (files.some((file) => !file.href)) {
          reportMissingFile()
          return
        }
        setAttachments(files)
        setAttachmentsReady(true)
      })
      .catch(() => {
        if (!cancelled) reportMissingFile()
      })
    return () => {
      cancelled = true
    }
  }, [isModalOpen, selectedEventId, selectedDate])

  // Declared before the Escape handler below so the compiler sees the ref
  // created and synced ahead of the effect that reads it.
  const closeModalRef = useRef(closeModal)
  useEffect(() => {
    closeModalRef.current = closeModal
  })

  const [dueDate, setDueDate] = useState<string>('')
  // Optional first day of a multi-day task; '' means the task has no start.
  const [taskStartDate, setTaskStartDate] = useState<string>('')
  const [dueTime, setDueTime] = useState<string>('09:00')
  const [dueAllDay, setDueAllDay] = useState(true)
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('NEEDS-ACTION')
  const completed = taskStatus === 'COMPLETED'
  const [priority, setPriority] = useState<TaskPriority | undefined>(undefined)
  const [selectedCategories, setSelectedCategories] = useState<string[]>(initialState.categories)

  // Unsaved changes: every field the form can edit, compared with the values
  // the form was seeded with. The reset below clears `seededSnapshot` when it
  // reseeds the form, and the render that follows records the seeded values.
  // Track file edits separately. A replacement can have the same name and
  // size, and serialising file data on every keystroke is expensive.
  const formSnapshot = JSON.stringify([
    title,
    description,
    location,
    startDate,
    startTime,
    endDate,
    endTime,
    isAllDay,
    calendarId,
    recurring,
    recurrence,
    interval,
    byWeekday,
    byMonthDay,
    byMonth,
    byDayOrdinals,
    endCondition,
    endOnDate,
    endAfterCount,
    travelDuration,
    transparency,
    reminders,
    attachmentsEdited,
    relatedTo,
    attendees,
    parentTaskId,
    dueDate,
    taskStartDate,
    dueTime,
    dueAllDay,
    taskStatus,
    priority,
    selectedCategories,
  ])
  const [seededSnapshot, setSeededSnapshot] = useState<string | null>(null)
  if (seededSnapshot === null) setSeededSnapshot(formSnapshot)
  // Text typed in a field but not yet added (an attendee address, a custom
  // reminder value) counts as a change as well.
  const [hasDraft, setHasDraft] = useState(false)
  const isDirty = hasDraft || (seededSnapshot !== null && formSnapshot !== seededSnapshot)

  // Escape closes the modal. With unsaved changes it asks first ("Save your
  // changes?", as the Android app does) instead of throwing them away. The
  // other dialogs stacked on this one handle their own Escape.
  const hasStackedDialog = showUnsavedDialog || showRecurrenceDialog || showDeleteDialog
  useEffect(() => {
    if (!isModalOpen || hasStackedDialog) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (isDirty) setShowUnsavedDialog(true)
      else closeModalRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isModalOpen, isDirty, hasStackedDialog])

  const lastSelectedEventId = useRef<string | null>(null)
  const lastSelectedDate = useRef<string | null>(null)
  // Opening the modal is itself a reset trigger, not just a change of target.
  // `openModal()` with no arguments (the `n` shortcut, the command palette, the
  // create drawer) leaves selectedEventId and selectedDate null, and closeModal
  // nulls them again — so on a second no-argument open neither ref changes and
  // the form below would keep the last event's values, including its reminders.
  const [pausedVersion, setPausedVersion] = useState<string>()
  const wasModalOpen = useRef(false)
  const titleInputRef = useRef<HTMLInputElement>(null)
  // The title input sits in the modal header, above the <form>, so it has to
  // be tied to the form by id. Without that it is not a form control at all:
  // Enter in it submits nothing, and its `required` never runs.
  const formId = useId()

  useFocusTrap(dialogRef, isModalOpen && !isClosing)

  // Title autocomplete
  const [titleSuggestions, setTitleSuggestions] = useState<CalendarEvent[]>([])
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  // Inline natural-language parse of the title, e.g. "lunch tomorrow 1pm".
  const [nlpSuggestion, setNlpSuggestion] = useState<NLPParseResult | null>(null)

  const handleTitleChange = (val: string): void => {
    setTitle(val)
    setHighlightedIndex(-1)

    // Inline NLP: only when creating a new event, and only surface a chip when
    // the parser actually extracted date/time words (i.e. stripped the title).
    if (!isEditing && val.trim().length >= 3) {
      try {
        const parsed = parseNaturalLanguage(val, {
          defaultDate: startDate ? parseISO(`${startDate}T00:00:00`) : new Date(),
        })
        const strippedSomething =
          parsed.title.trim().length > 0 && parsed.title.trim() !== val.trim()
        setNlpSuggestion(strippedSomething && parsed.confidence >= 0.5 ? parsed : null)
      } catch {
        setNlpSuggestion(null)
      }
    } else {
      setNlpSuggestion(null)
    }

    // Smart defaults: for a new event, quietly pre-fill the calendar and
    // event length the user usually picks for this kind of title — but only
    // for fields they haven't manually overridden this session.
    if (!isEditing && val.trim().length >= 3) {
      const suggestion = useSmartDefaultsStore.getState().suggest(val)
      if (
        suggestion.calendarId &&
        !calendarTouchedRef.current &&
        calendars.some((c) => c.id === suggestion.calendarId)
      ) {
        setCalendarId(suggestion.calendarId)
      }
      if (suggestion.durationMinutes && !durationTouchedRef.current && !isAllDay) {
        const [h, m] = startTime.split(':').map(Number)
        if (Number.isFinite(h) && Number.isFinite(m)) {
          const endMins = h * 60 + m + suggestion.durationMinutes
          const endH = Math.floor(endMins / 60) % 24
          const endM = endMins % 60
          setEndTime(`${pad2(endH)}:${pad2(endM)}`)
        }
      }
    }

    if (val.length < 2) {
      setTitleSuggestions([])
      return
    }
    const q = val.toLowerCase()
    const matches = events
      .filter((e) => e.title.toLowerCase().includes(q))
      .sort((a, b) => {
        // Prefer titles that start with the query
        const aStart = a.title.toLowerCase().startsWith(q) ? 0 : 1
        const bStart = b.title.toLowerCase().startsWith(q) ? 0 : 1
        return aStart - bStart || new Date(b.start).getTime() - new Date(a.start).getTime()
      })
      .slice(0, 5)
    setTitleSuggestions(matches)
  }

  const applySuggestion = (ev: CalendarEvent): void => {
    setTitle(ev.title)
    setDescription(ev.description || '')
    selectedPlaceRef.current = undefined
    setLocation(ev.location || '')
    setSelectedCategories(ev.categories || [])
    setRelatedTo(ev.relatedTo || [])
    // Fill time only if still on the untouched default (09:00 + default duration)
    if (startTime === '09:00' && endTime === addMinutesToTimeStr('09:00', defaultDuration)) {
      const evStart = parseISO(ev.start)
      setStartTime(format(evStart, 'HH:mm'))
      const evEnd = parseISO(ev.end)
      setEndTime(format(evEnd, 'HH:mm'))
    }
    setTitleSuggestions([])
    setHighlightedIndex(-1)
    setNlpSuggestion(null)
    titleInputRef.current?.focus()
  }

  const applyNlpSuggestion = (parsed: NLPParseResult): void => {
    setTitle(parsed.title)
    setStartDate(format(parsed.startDate, 'yyyy-MM-dd'))
    setIsAllDay(parsed.isAllDay)
    if (!parsed.isAllDay) {
      setStartTime(format(parsed.startDate, 'HH:mm'))
      const end = parsed.endDate
        ? parsed.startDate < parsed.endDate
          ? parsed.endDate
          : new Date(parsed.startDate.getTime() + (parsed.duration ?? 60) * 60000)
        : new Date(parsed.startDate.getTime() + (parsed.duration ?? 60) * 60000)
      setEndDate(format(end, 'yyyy-MM-dd'))
      setEndTime(format(end, 'HH:mm'))
    } else {
      setEndDate(format(parsed.endDate ?? parsed.startDate, 'yyyy-MM-dd'))
    }
    if (parsed.location) {
      selectedPlaceRef.current = undefined
      setLocation(parsed.location)
    }
    if (parsed.recurrence) {
      setRecurring(true)
      setRecurrence(parsed.recurrence.frequency)
      if (parsed.recurrence.interval) setInterval(parsed.recurrence.interval)
    }
    setNlpSuggestion(null)
    setTitleSuggestions([])
    titleInputRef.current?.focus()
  }

  const handleTitleKeyDown = (e: React.KeyboardEvent): void => {
    // Accept an inline NLP parse with Tab (when no history suggestion is active).
    if (
      nlpSuggestion &&
      !showSuggestions &&
      (e.key === 'Tab' || (e.key === 'Enter' && e.shiftKey))
    ) {
      e.preventDefault()
      applyNlpSuggestion(nlpSuggestion)
      return
    }
    if (!showSuggestions) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      setHighlightedIndex((i) => Math.min(i + 1, titleSuggestions.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      setHighlightedIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && highlightedIndex >= 0) {
      e.preventDefault()
      applySuggestion(titleSuggestions[highlightedIndex])
    } else if (e.key === 'Escape') {
      setTitleSuggestions([])
    } else if (e.key === 'Tab') {
      setTitleSuggestions([])
    }
  }

  useEffect(() => {
    const justOpened = isModalOpen && !wasModalOpen.current
    wasModalOpen.current = isModalOpen

    // The accepted save path latches `isSavingRef` and leaves it latched, on
    // the reasoning that the unmount takes the ref with it. It doesn't: a
    // closed modal renders `null` but stays mounted, so without this the latch
    // outlives the save and every later submit is dropped on the floor with
    // the modal left hanging open. A fresh open is a fresh save.
    if (justOpened) isSavingRef.current = false

    if (
      justOpened ||
      selectedEventId !== lastSelectedEventId.current ||
      selectedDate !== lastSelectedDate.current
    ) {
      setPausedVersion(undefined)
      lastSelectedEventId.current = selectedEventId
      lastSelectedDate.current = selectedDate

      // Read fresh state via getState() so the form only resets when
      // selectedEventId or selectedDate actually change - not when
      // events/calendars change in the background (e.g. during CalDAV sync).
      const state = useCalendarStore.getState()
      const currentEvents = state.events
      const currentSelectedEventType = state.selectedEventType
      const currentEvent = findEventById(currentEvents, selectedEventId)
      const requiredComponent =
        currentSelectedEventType === 'task' || currentEvent?.type === 'task' ? 'VTODO' : 'VEVENT'
      // Must match `compatibleCalendars` above, read-only exclusion included.
      // When these two lists disagree, the form defaults `calendarId` to a
      // calendar the Create button then rejects, and the button greys out with
      // no visible cause.
      const currentCalendars = state.calendars.filter(
        (calendar) =>
          (!calendar.supportedComponents ||
            calendar.supportedComponents.includes(requiredComponent)) &&
          !calendar.readOnly
      )
      const currentCategories = state.categories

      const formDefaults = getInitialFormState(
        isModalOpen,
        selectedEventId,
        selectedDate,
        selectedEndDate,
        currentEvents,
        currentCalendars,
        currentCategories,
        useSettingsStore.getState().defaultDuration,
        useSettingsStore.getState().defaultReminderMinutes
      )

      calendarTouchedRef.current = false
      durationTouchedRef.current = false
      setSeededSnapshot(null)

      const requestedParent = subtaskParentId
        ? currentEvents.find((event) => event.id === subtaskParentId && event.type === 'task')
        : undefined
      // Seed from formDefaults; if the caller passed an initialTitle (e.g. the
      // TodoView composer), override with that. This means the user's typed
      // text isn't lost when they press Enter in the inline composer.
      // pendingEventPrefill (from the AI photo-import flow) takes the next
      // precedence slot below initialTitle — start/end are already seeded via
      // selectedDate/selectedEndDate (the drawer passes extracted.start/end
      // straight into openModal()'s existing date/endDate params).
      const prefillTitle = pendingEventPrefill?.title
      const prefillDescription = pendingEventPrefill?.description
      const prefillLocation = pendingEventPrefill?.location
      setTitle(initialTitle ?? prefillTitle ?? formDefaults.title)
      setDescription(prefillDescription ?? formDefaults.description)
      selectedPlaceRef.current = undefined
      setLocation(prefillLocation ?? formDefaults.location)
      setStartDate(formDefaults.startDate)
      setStartTime(formDefaults.startTime)
      setEndDate(formDefaults.endDate)
      setEndTime(formDefaults.endTime)
      setFormTimezone(formDefaults.timezone)
      setNewEventTimezoneOpen(false)
      setIsAllDay(
        pendingEventPrefill?.allDay !== undefined
          ? pendingEventPrefill.allDay
          : formDefaults.isAllDay
      )
      setCalendarId(requestedParent?.calendarId ?? initialCalendarId ?? formDefaults.calendarId)
      setRecurring(formDefaults.recurring)
      setRecurrence(formDefaults.recurrence)
      setInterval(formDefaults.interval)
      setByWeekday(formDefaults.byWeekday)
      setByMonthDay(formDefaults.byMonthDay)
      setByMonth(formDefaults.byMonth)
      setByDayOrdinals(formDefaults.byDayOrdinals)
      setEndCondition(formDefaults.endCondition)
      setEndOnDate(formDefaults.endOnDate)
      setEndAfterCount(formDefaults.endAfterCount)
      setTravelDuration(formDefaults.travelDuration)
      setTransparency(formDefaults.transparency)
      setReminders(formDefaults.reminders)
      setShowDescription(!!(prefillDescription ?? formDefaults.description))
      setSelectedCategories(formDefaults.categories)
      setRelatedTo(formDefaults.relatedTo)
      setAttendees(formDefaults.attendees)
      setOrganizer(formDefaults.organizer)
      setParentTaskId(currentEvent?.parentTaskId ?? requestedParent?.id)

      if (pendingEventPrefill) {
        useCalendarStore.getState().setPendingEventPrefill(null)
      }

      // R2.7 — `findEventById`, not an exact match: an expanded occurrence's id
      // is the synthetic `${masterId}-${occurrenceKey}` and matches nothing in
      // the store, so an exact lookup found no task at all and fell through to
      // the "new task" branch below — which dated the form TODAY. That hit
      // every recurring task opened from a calendar view.
      const existingEvent = currentEvent
      if (existingEvent?.type === 'task') {
        // For an expanded occurrence the id carries the date it stands for.
        // The master's own dueDate is the series anchor, which is a different
        // date and not the one the user clicked.
        const masterId = formDefaults.originalEventId
        const occurrenceKey =
          masterId && selectedEventId?.startsWith(`${masterId}-`)
            ? selectedEventId.slice(masterId.length + 1)
            : undefined
        // The due date is shown on the user's home day, the same frame as the
        // time above. Reading the stored zone-wall date instead (a UTC task
        // due 05:00 is 21:00 the day before in Los Angeles) put the modal a
        // day ahead of the calendar and wrote that date back on save.
        const dueInstant = occurrenceKey ?? existingEvent.dueDate ?? existingEvent.start
        const taskDueDate = existingEvent.isAllDay
          ? dueInstant.split('T')[0]
          : homeDayKey(toEventInstant(dueInstant, existingEvent.timezone))
        setDueDate(taskDueDate)
        seededDueDateRef.current = taskDueDate
        // Seed from DUE, not DTSTART: clients such as Nextcloud write a start
        // one second before the due, and the form's time field is the due.
        const taskTime = formatHome(
          toEventInstant(existingEvent.dueDate ?? existingEvent.start, existingEvent.timezone),
          'HH:mm'
        )
        setDueTime(taskTime !== '00:00' ? taskTime : '09:00')
        setDueAllDay(existingEvent.isAllDay ?? true)
        // Only a plain task keeps a start; a recurring series' DTSTART is its
        // anchor, not a range start.
        const range =
          existingEvent.rruleString || existingEvent.recurrence ? null : taskDayRange(existingEvent)
        setTaskStartDate(range?.startKey ?? '')
        setTaskStatus(statusOf(existingEvent))
        setPriority(existingEvent.priority)
      } else if (currentSelectedEventType === 'task') {
        // `.split('T')` — selectedDate is a bare `yyyy-MM-dd` from the todo
        // composer but a full local datetime from the AI photo import, and
        // the due-date field only ever wants the date half.
        const newTaskDueDate =
          requestedParent?.dueDate?.split('T')[0] ||
          selectedDate?.split('T')[0] ||
          homeDayKey(new Date())
        setDueDate(newTaskDueDate)
        seededDueDateRef.current = newTaskDueDate
        // A new task carries a time so its due-time alert has an instant to
        // fire at. A clicked hour (right-click in day/week) supplies it;
        // otherwise default to 09:00. An explicit all-day photo prefill and
        // the week-scoped task form (initialTaskStartDate) stay date-only.
        const selectedTime = selectedDate?.includes('T')
          ? selectedDate.split('T')[1]?.slice(0, 5)
          : undefined
        const keepAllDay = pendingEventPrefill?.allDay === true || Boolean(initialTaskStartDate)
        setDueTime(selectedTime || '09:00')
        setDueAllDay(keepAllDay)
        setTaskStartDate(initialTaskStartDate ?? '')
        setTaskStatus('NEEDS-ACTION')
        setPriority(undefined)
      } else {
        setDueDate('')
        setTaskStartDate('')
        seededDueDateRef.current = ''
        setDueTime('09:00')
        setDueAllDay(true)
        setTaskStatus('NEEDS-ACTION')
        setPriority(undefined)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally only reset on user-initiated event/date/endDate changes
  }, [
    isModalOpen,
    selectedEventId,
    selectedDate,
    selectedEndDate,
    subtaskParentId,
    initialCalendarId,
    initialTaskStartDate,
  ])

  // Auto-focus title input when creating a new event. On mobile this waits
  // for the entrance to finish: focusing mid-flight opens the soft keyboard,
  // which resizes the `100dvh` sheet while it's still travelling and shows up
  // as a stutter halfway through the slide.
  useEffect(() => {
    if (isModalOpen && !selectedEventId) {
      const delay = isMobile && !prefersReducedMotion ? 340 : 50
      const timer = setTimeout(() => titleInputRef.current?.focus(), delay)
      return () => clearTimeout(timer)
    }
  }, [isModalOpen, selectedEventId, isMobile, prefersReducedMotion])

  const isEditing = selectedEventId !== null
  // A webcal subscription's calendar — mutation is blocked, matching
  // isCalendarReadOnly() in calendarStore.ts (store actions themselves stay
  // unguarded since sync writes to these calendars legitimately).
  const currentCalendar = calendars.find((c) => c.id === calendarId)
  const isCurrentCalendarReadOnly = currentCalendar?.readOnly === true
  const remindersMuted = calendarMutesReminders(currentCalendar)
  const isRecurringEvent = initialState.recurring
  const showSuggestions = !isEditing && titleSuggestions.length > 0
  const originalEventId = initialState.originalEventId
  // R2.7 — Must resolve occurrence ids back to their master. An exact match
  // left `eventType` undefined for every expanded occurrence of a recurring
  // task, so `isTaskMode` was false and saving wrote `type: 'event'` — editing
  // any occurrence silently converted the whole series into events, and the
  // due-date/all-day fields were dropped on the way out.
  const existingEventForMode = findEventById(events, selectedEventId)
  const writer = useTabWriter()
  // Keep the draft in its original form. Never transfer its contents or
  // silently submit fields from an older version of the event.
  useEffect(() => {
    if (!isModalOpen) return
    const original = eventVersion(
      findEventById(useCalendarStore.getState().events, selectedEventId)
    )
    return subscribeTab(() => {
      if (!isWriter() && selectedEventId) setPausedVersion(original)
    })
  }, [isModalOpen, selectedEventId])
  const staleDraft =
    pausedVersion !== undefined && pausedVersion !== eventVersion(existingEventForMode)

  const eventType = existingEventForMode?.type

  // Actions that operate on the event as a whole rather than on a form field.
  // They read the saved event, not the draft: exporting or mailing unsaved
  // edits would describe something that does not exist yet.
  const eventActionsMailto = useMemo(
    () =>
      existingEventForMode
        ? buildMailtoUri(
            existingEventForMode,
            existingEventForMode.attendees ?? [],
            existingEventForMode.organizer,
            {
              use24Hour: timeFormat !== '12h',
              selfEmail: existingEventForMode.organizer?.email,
            }
          )
        : null,
    [existingEventForMode, timeFormat]
  )

  const copyAttendeeEmails = async (): Promise<void> => {
    if (!eventActionsMailto) return
    try {
      await navigator.clipboard.writeText(eventActionsMailto.recipients.join(', '))
      showToast(
        eventActionsMailto.recipients.length === 1
          ? t('modals.eventModal.addressCopied')
          : t('modals.eventModal.addressesCopied', { count: eventActionsMailto.recipients.length })
      )
    } catch {
      showToast(t('modals.eventModal.couldNotAccessClipboard'))
    }
  }

  const eventActions: { label: string; dataComponent: string; onClick: () => void }[] =
    existingEventForMode
      ? [
          {
            label: t('modals.eventModal.downloadIcs'),
            dataComponent: 'export-event-ics',
            onClick: () => exportSingleEventIcs(existingEventForMode),
          },
          ...(eventActionsMailto
            ? [
                {
                  label:
                    eventActionsMailto.recipients.length === 1
                      ? t('modals.eventModal.copyAttendeeEmail')
                      : t('modals.eventModal.copyAttendeeEmails'),
                  dataComponent: 'copy-attendee-emails',
                  onClick: () => void copyAttendeeEmails(),
                },
              ]
            : []),
        ]
      : []
  const isTaskMode = selectedEventType === 'task' || eventType === 'task'
  const parentTaskOptions = useMemo(() => {
    if (!isTaskMode) return []
    const excludedIds = new Set<string>([selectedEventId ?? ''])
    let changed = true
    while (changed) {
      changed = false
      for (const task of events) {
        if (task.parentTaskId && excludedIds.has(task.parentTaskId) && !excludedIds.has(task.id)) {
          excludedIds.add(task.id)
          changed = true
        }
      }
    }
    return events.filter(
      (task) => task.type === 'task' && task.calendarId === calendarId && !excludedIds.has(task.id)
    )
  }, [calendarId, events, isTaskMode, selectedEventId])
  const directSubtasks = useMemo(
    () => (selectedEventId ? getDirectSubtasks(events, selectedEventId) : []),
    [events, selectedEventId]
  )
  const subtasks = useMemo(
    () =>
      selectedEventId
        ? getVisibleTaskDescendants(events, selectedEventId, taskCollapse.collapsedTaskIds)
        : [],
    [events, selectedEventId, taskCollapse.collapsedTaskIds]
  )
  const readOnlyTaskIds = useMemo(
    () =>
      new Set(
        events
          .filter(
            (task) =>
              task.type === 'task' &&
              calendars.find((calendar) => calendar.id === task.calendarId)?.readOnly === true
          )
          .map((task) => task.id)
      ),
    [calendars, events]
  )

  const handleSubtaskToggle = useCallback(
    async (task: CalendarEvent, control: Element): Promise<void> => {
      if (readOnlyTaskIds.has(task.id)) return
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
    },
    [
      completeTask,
      completeTaskOccurrence,
      readOnlyTaskIds,
      saveRecurrenceOverride,
      updateCalDAVEvent,
      completeTaskOccurrenceRolling,
      saveRollingTaskCompletion,
      getCalendar,
    ]
  )

  // R2.7 — When a task may not recur, and why.
  //
  // A due date is required because it is what Calino writes as DTSTART, and
  // RFC 5545 §3.6.2 has nothing to anchor a recurrence set to without one.
  // The RELATED-TO cases are a product decision rather than a spec limit: the
  // parent/child link has no per-occurrence form, so a recurring parent would
  // have to either share one set of subtasks across every occurrence or
  // silently fan them out — neither is representable in a way other clients
  // would read back correctly.
  const taskRecurrenceDisabledReason = !isTaskMode
    ? undefined
    : !dueDate
      ? t('modals.eventModal.needsDueDate')
      : parentTaskId
        ? t('modals.eventModal.subtasksCannotRepeat')
        : directSubtasks.length > 0
          ? t('modals.eventModal.tasksWithSubtasksCannotRepeat')
          : taskStartDate
            ? t('modals.eventModal.startDateCannotRepeat')
            : undefined
  // The start that is actually saved: only a day strictly before the due day
  // makes a range, and only for a task that does not repeat.
  const effectiveTaskStart =
    isTaskMode && dueDate && taskStartDate && taskStartDate < dueDate.split('T')[0]
      ? taskStartDate
      : ''
  const recurrenceAllowed = !isTaskMode || !taskRecurrenceDisabledReason

  const hasChanges = useMemo(() => {
    if (!existingEventForMode) return true

    const attendeesChanged =
      JSON.stringify(attendees) !== JSON.stringify(existingEventForMode.attendees || [])
    const remindersChanged =
      JSON.stringify(reminders) !== JSON.stringify(existingEventForMode.reminders || [])

    // R2.7 — Recurrence participates in BOTH branches now that tasks can
    // recur. Leaving it out of the task branch made a recurrence-only edit
    // look like "no changes", and saveEvent closes the modal without writing
    // when nothing changed — so the old rule survived even a hard refresh.
    const recurrenceChanged = hasRecurrenceChanged(
      {
        recurring,
        frequency: recurrence,
        interval,
        byWeekday,
        byMonthDay,
        byMonth,
        byDayOrdinals,
        endCondition,
        endOnDate,
        endAfterCount,
      },
      existingEventForMode
    )

    if (isTaskMode) {
      const taskTime = dueAllDay ? '00:00:00' : `${dueTime}:00`
      const taskDueDate = dueDate ? (dueAllDay ? dueDate : `${dueDate}T${taskTime}`) : undefined
      const currentStart = dueDate
        ? `${effectiveTaskStart || dueDate}T${taskTime}`
        : existingEventForMode.start
      return (
        title !== existingEventForMode.title ||
        description !== (existingEventForMode.description || '') ||
        location !== (existingEventForMode.location || '') ||
        currentStart !== existingEventForMode.start ||
        taskDueDate !== existingEventForMode.dueDate ||
        (dueDate ? dueAllDay : (existingEventForMode.isAllDay ?? true)) !==
          (existingEventForMode.isAllDay ?? true) ||
        taskStatus !== statusOf(existingEventForMode) ||
        priority !== existingEventForMode.priority ||
        recurrenceChanged ||
        parentTaskId !== existingEventForMode.parentTaskId ||
        calendarId !== existingEventForMode.calendarId ||
        JSON.stringify(selectedCategories) !==
          JSON.stringify(existingEventForMode.categories || []) ||
        JSON.stringify(relatedTo) !== JSON.stringify(existingEventForMode.relatedTo || []) ||
        attendeesChanged ||
        attachmentsEdited ||
        remindersChanged
      )
    }

    const localStart = isAllDay ? `${startDate}T00:00:00` : `${startDate}T${startTime}:00`
    const localEnd = isAllDay ? `${endDate}T23:59:59` : `${endDate}T${endTime}:00`
    const existingStart = formatInZone(
      toEventInstant(existingEventForMode.start, existingEventForMode.timezone),
      formZone,
      "yyyy-MM-dd'T'HH:mm:ss"
    )
    const existingEnd = formatInZone(
      toEventInstant(existingEventForMode.end, existingEventForMode.timezone),
      formZone,
      "yyyy-MM-dd'T'HH:mm:ss"
    )

    return (
      title !== existingEventForMode.title ||
      description !== (existingEventForMode.description || '') ||
      location !== (existingEventForMode.location || '') ||
      localStart !== existingStart ||
      localEnd !== existingEnd ||
      (!isAllDay && formTimezone !== initialState.timezone) ||
      isAllDay !== existingEventForMode.isAllDay ||
      recurrenceChanged ||
      travelDuration !== existingEventForMode.travelDuration ||
      calendarId !== existingEventForMode.calendarId ||
      JSON.stringify(selectedCategories) !==
        JSON.stringify(existingEventForMode.categories || []) ||
      JSON.stringify(relatedTo) !== JSON.stringify(existingEventForMode.relatedTo || []) ||
      attendeesChanged ||
      attachmentsEdited ||
      remindersChanged
    )
  }, [
    existingEventForMode,
    isTaskMode,
    title,
    description,
    location,
    startDate,
    startTime,
    endDate,
    endTime,
    isAllDay,
    formZone,
    formTimezone,
    initialState.timezone,
    dueDate,
    effectiveTaskStart,
    dueTime,
    dueAllDay,
    taskStatus,
    priority,
    parentTaskId,
    recurring,
    recurrence,
    interval,
    byWeekday,
    byMonthDay,
    byMonth,
    byDayOrdinals,
    endCondition,
    endOnDate,
    endAfterCount,
    travelDuration,
    calendarId,
    selectedCategories,
    relatedTo,
    attendees,
    attachmentsEdited,
    reminders,
  ])

  const candidateEvents = useMemo(() => {
    return events.filter((e) => {
      if (e.id === selectedEventId) return false
      if (e.type === 'journal') return false
      if (!e.start.startsWith(startDate)) return false
      return true
    })
  }, [events, selectedEventId, startDate])

  // R3.4 — single source of truth for end-before-start. Used by:
  //   - the form's Save button (disabled prop)
  //   - the submit handler (toast + early return)
  //   - saveEvent (called from the recurrence-dialog confirm path)
  //   Each of those three sites used to inline-compute this; consolidating
  // here keeps them in lockstep. Declared ahead of all three consumers so the
  // compiler can keep the memoization.
  const isTimeRangeInvalid = useMemo(() => {
    // Tasks don't have a real start/end range — start and end are saved as
    // the same timestamp (mirroring the due date/time), which would always
    // trip the endMs <= startMs check below and permanently disable Save.
    if (isTaskMode) return false
    if (!isAllDay) {
      const startMs = parseFormWall(`${startDate}T${startTime}:00`).getTime()
      const endMs = parseFormWall(`${endDate}T${endTime}:00`).getTime()
      return endMs <= startMs
    }
    return endDate < startDate
  }, [isTaskMode, isAllDay, startDate, startTime, endDate, endTime, parseFormWall])

  // Check only valid, busy timed drafts; never expand a potentially years-long
  // range while the user is partway through editing the date fields.
  const checkOverlap = overlapSuggestions && !isTaskMode && !isAllDay && transparency !== 'transparent' && !isTimeRangeInvalid
  const draftStart = checkOverlap ? +parseFormWall(`${startDate}T${startTime}:00`) : NaN
  const draftEnd = checkOverlap ? +parseFormWall(`${endDate}T${endTime}:00`) : NaN

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!isWriter() || staleDraft || !attachmentsReady) return

    // Synchronous re-entrancy guard. The ref is flipped true by `saveEvent`
    // itself, so a submit queued behind an accepted one is dropped rather than
    // creating a duplicate event.
    if (isSavingRef.current) return

    if (!title.trim()) {
      showToast(t('modals.eventModal.titleRequired'))
      return
    }

    if (isTimeRangeInvalid) {
      // R3.4 — end-before-start. Toast text mirrors what saveEvent shows
      // when the same condition is hit via the recurrence-dialog path.
      showToast(
        isAllDay
          ? t('modals.eventModal.endDateBeforeStart')
          : t('modals.eventModal.endTimeBeforeStart')
      )
      return
    }

    // Stored exceptions are already detached, so save them back as the same occurrence.
    if (
      isEditing &&
      initialState.isRecurringInstance &&
      existingEventForMode?.recurrenceId &&
      hasChanges
    ) {
      saveEvent('this')
      return
    }

    // A cancelled master has no generated occurrence to edit.
    if (
      isTaskMode &&
      existingEventForMode?.taskStatus === 'CANCELLED' &&
      !existingEventForMode.recurrenceId
    ) {
      saveEvent('all')
      return
    }

    if (isEditing && isRecurringEvent && hasChanges) {
      setShowRecurrenceDialog(true)
      return
    }

    saveEvent('all')
  }

  /**
   * Apply the form to the local store, then close — the CalDAV write is kicked
   * off detached rather than awaited, so the modal never sits there spinning
   * for a network round trip. The global progress pill speaks for the write
   * from then on (every function `useCalDAV` returns is progress-tracked), and
   * a failure surfaces as a toast plus `syncStatus: 'failed'` on the event
   * itself, both of which outlive this component.
   *
   * Synchronous on purpose: nothing may touch this component's state after the
   * close, and the only way to guarantee that is to have no `await` before it.
   */
  const saveEvent = (mode: RecurrenceEditMode): void => {
    if (!isWriter() || staleDraft || !attachmentsReady) return
    // Defensive guard: also called from `handleRecurrenceDialogConfirm`, which
    // a user can rapid-click just like the form's Save button.
    if (isSavingRef.current) return
    isSavingRef.current = true
    // Set when the save was accepted and the modal closed, so the guard above
    // stays latched; a validation bail-out releases it instead (see `finally`).
    let accepted = false
    /**
     * Server writes for changes the store already has. Run in order after the
     * close: a series split must truncate the master before it creates the new
     * series, and each entry reports its own failure, so one must not cancel
     * the next.
     */
    const networkWrites: Array<() => Promise<void>> = []
    let committedPlace: EventPlace | undefined
    const recordSelectedPlace = (id: string) => {
      const place = selectedPlaceRef.current
      const event = useCalendarStore.getState().events.find((e) => e.id === id)
      if (place && event && place.label === event.location) {
        committedPlace = useLocationSettingsStore.getState().rememberPlace(event, place)
      }
    }
    const taskProgress = isTaskMode ? taskStatusPatch(taskStatus, existingEventForMode) : {}
    try {
      if (isEditing && !hasChanges) {
        // Explicit Save can associate a point even if the selected result has
        // exactly the current address. No network write is needed.
        if (!isRecurringEvent && selectedEventId) recordSelectedPlace(selectedEventId)
        closeModal()
        return
      }

      if (!title.trim()) {
        showToast(t('modals.eventModal.titleRequired'))
        return
      }

      // R3.4 follow-up: also check the time range here. The handleSubmit guard
      // catches the form-submit path, but saveEvent is also called directly
      // from handleRecurrenceDialogConfirm (when editing a recurring event
      // opens the "edit one / edit following / edit all" dialog) — that path
      // bypasses handleSubmit's check, so a recurring event edit with
      // end<start would slip through. Reuses the isTaskMode-aware
      // isTimeRangeInvalid memo instead of recomputing (was drifting out of
      // sync with it — the previous inline copy didn't skip tasks).
      if (isTimeRangeInvalid) {
        showToast(
          isAllDay
            ? t('modals.eventModal.endDateBeforeStart')
            : t('modals.eventModal.endTimeBeforeStart')
        )
        return
      }

      const localStart = isAllDay ? `${startDate}T00:00:00` : `${startDate}T${startTime}:00`
      const localEnd = isAllDay ? `${endDate}T23:59:59` : `${endDate}T${endTime}:00`

      // Issue #126: a timed item used to be stored as a bare UTC instant, which
      // throws away the zone the user picked. The instant is right, but an
      // RRULE attached to it is evaluated on *UTC* weekdays — for a 23:00 start
      // west of UTC that is the next day, so "every Mon–Fri" ran Sun–Thu. Stamp
      // the home zone and store the wall clock instead, the same shape a
      // synced TZID item has: the recurrence then repeats on the weekdays the
      // user chose, at the wall time they chose, and it exports as
      // `DTSTART;TZID=…` so other CalDAV clients agree with us.
      //
      // #281 — the form's wall clocks are in `formZone`: the zone the user
      // picked, the event's own TZID when it opened with a usable one, or home.
      // Those are stamped as-is. The one item left on instants is a timed
      // event whose stored TZID this browser cannot resolve (the form fell
      // back to home fields): its zone stays, and createIcalDateTime converts
      // the instant to it on write. Tasks never take a picked zone — the due
      // editor works in home.
      const editedStoredEvent = isEditing
        ? events.find((event) => event.id === selectedEventId) ||
          (originalEventId ? events.find((event) => event.id === originalEventId) : undefined)
        : undefined
      // Tasks carry their all-day-ness in `dueAllDay`, which is also what the
      // written `isAllDay` resolves to below.
      const effectiveAllDay = isTaskMode ? dueAllDay : isAllDay
      const pickedZone = isTaskMode ? null : formTimezone
      const stampDeviceZone = !effectiveAllDay && (!!pickedZone || !editedStoredEvent?.timezone)
      // An existing timed task keeps the frame it is stored in (floating, UTC
      // or a TZID), so saving it never changes what other clients are told.
      // The due editor works in home wall clocks, converted on the way out; a
      // new task is stamped with the home zone.
      const storedTask =
        (originalEventId ? events.find((event) => event.id === originalEventId) : undefined) ??
        editedStoredEvent
      const timedTask = isTaskMode && !effectiveAllDay
      const taskFrame =
        timedTask && storedTask && !storedTask.isAllDay && storedTask.dueDate
          ? storedTask
          : undefined
      const inTaskFrame = (wall: string): string =>
        taskFrame ? homeWallInFrame(taskFrame, wall) : wall
      const eventTimezone = taskFrame
        ? taskFrame.timezone
        : timedTask
          ? homeTimezone()
          : stampDeviceZone
            ? (pickedZone ?? homeTimezone())
            : editedStoredEvent?.timezone
      /** A timed wall clock in the form's zone, stored in the item's own frame. */
      const storeTimed = (localWall: string): string =>
        stampDeviceZone ? localWall : parseFormWall(localWall).toISOString()

      const startDateTime = isAllDay ? `${startDate}T00:00:00` : storeTimed(localStart)
      const endDateTime = isAllDay ? `${endDate}T00:00:00` : storeTimed(localEnd)

      const recurrenceRule: RecurrenceRule | undefined = recurring
        ? {
            frequency: recurrence,
            interval: interval > 1 ? interval : 1,
            byWeekday: byWeekday.length > 0 ? byWeekday : undefined,
            byMonthDay: byMonthDay.length > 0 ? byMonthDay : undefined,
            byMonth: byMonth.length > 0 ? byMonth : undefined,
            byDayOrdinals: byDayOrdinals.length > 0 ? byDayOrdinals : undefined,
            endDate: endCondition === 'on' && endOnDate ? `${endOnDate}T23:59:59` : undefined,
            count: endCondition === 'after' ? endAfterCount : undefined,
          }
        : undefined

      // R2.7 — Tasks now carry recurrence like events do. What stays forced off
      // for a task is the rest of the "More" panel (reminders, travel time,
      // transparency), which has no VTODO meaning in the current scope.
      //
      // isAllDay rides along because every buildRRuleString call below writes
      // the event's stored rruleString, and writeRRule (icalTypeMapping)
      // prefers that string over rebuilding from the rule. Without the flag
      // here, an all-day series went to the server as a timed
      // `UNTIL=…T045959Z` — RFC 5545 §3.3.10 requires UNTIL match DTSTART's
      // value type, and west of UTC that instant is the *next* day, so the
      // series ran a day long.
      const effectiveRecurrence =
        recurrenceAllowed && recurrenceRule
          ? { ...recurrenceRule, isAllDay: isTaskMode ? dueAllDay : isAllDay }
          : undefined

      const taskTime = dueAllDay ? '00:00:00' : `${dueTime}:00`
      const taskEndTime = dueAllDay ? '23:59:59' : `${dueTime}:00`

      // An event with attendees names its organizer: the user's own address on
      // the calendar's account. Read from storage at save time, so an address a
      // sync learnt while the modal was open still counts.
      const accountId = calendars.find((calendar) => calendar.id === calendarId)?.accountId
      const savedOrganizer = organizerForSave(
        organizer,
        attendees,
        accountId ? getAccountById(accountId) : undefined
      )

      if (isEditing && selectedEventId) {
        // For recurring-instance edits ("this occurrence" / "this and following"),
        // the clicked occurrence's date is encoded in the instance id as
        // `masterId-<ISO>` and differs from the form's start date (which reflects
        // the master's first occurrence). Anchor those edits to the clicked
        // occurrence's date, preserving the event's time-of-day and duration
        // (including any edits the user made in the form). Falls back to the form
        // date for non-instance ids (plain master edits).
        const selectedStoredEvent = events.find((event) => event.id === selectedEventId)
        // R2.7 — Same resolution the delete path uses: a detached override's
        // RECURRENCE-ID when there is one, otherwise the id's occurrence
        // suffix. That suffix is a bare `YYYY-MM-DD` for all-day items — which
        // every all-day recurring task is — and the old ISO-timestamp-only
        // regex here rejected it outright ("Invalid event data").
        const occurrenceKey = originalEventId
          ? getOccurrenceStart(selectedStoredEvent, selectedEventId, originalEventId)
          : undefined
        // Tasks use the form's due day: it is already the home day of the
        // clicked occurrence, while a raw occurrence key carries the zone date.
        let occDateStr =
          (isTaskMode && dueDate ? dueDate : occurrenceKey?.split('T')[0]) || startDate
        if (occurrenceKey && !isTaskMode && !isAllDay) {
          // Expanded ids carry UTC instants, while the editor uses the event's
          // local date. Existing overrides already have their own form date.
          const sourceZone = initialState.timezone ?? homeZone
          occDateStr = selectedStoredEvent?.recurrenceId
            ? startDate
            : zonedDayKey(
                toEventInstant(occurrenceKey, initialState.timezone ?? undefined),
                sourceZone
              )
        }
        const durationMs = stampDeviceZone
          ? parseFormWall(endDateTime).getTime() - parseFormWall(startDateTime).getTime()
          : new Date(endDateTime).getTime() - new Date(startDateTime).getTime()
        const occStartDateTime = isTaskMode
          ? `${occDateStr}T${taskTime}`
          : isAllDay
            ? `${occDateStr}T00:00:00`
            : storeTimed(`${occDateStr}T${startTime}:00`)
        let occEndDateTime: string
        if (isTaskMode) {
          occEndDateTime = `${occDateStr}T${taskEndTime}`
        } else if (isAllDay) {
          const spanDays = Math.round(
            (new Date(`${endDate}T00:00:00Z`).getTime() -
              new Date(`${startDate}T00:00:00Z`).getTime()) /
              86400000
          )
          const endD = new Date(`${occDateStr}T00:00:00Z`)
          endD.setUTCDate(endD.getUTCDate() + spanDays)
          occEndDateTime = `${endD.toISOString().split('T')[0]}T00:00:00`
        } else if (stampDeviceZone) {
          // Wall-clock frame: add the duration to the instant, then read it
          // back as a wall clock in the event zone so a DST transition inside
          // the occurrence does not shift the stored end by an hour.
          const occEnd = new Date(
            toEventInstant(occStartDateTime, eventTimezone).getTime() + durationMs
          )
          occEndDateTime = formatInZone(occEnd, formZone, "yyyy-MM-dd'T'HH:mm:ss")
        } else {
          occEndDateTime = new Date(new Date(occStartDateTime).getTime() + durationMs).toISOString()
        }

        if (mode === 'this' && originalEventId) {
          const masterEvent = events.find((e) => e.id === originalEventId)
          if (!masterEvent) {
            showToast(t('modals.eventModal.masterEventNotFoundEditOccurrence'))
            return
          }

          const originalOccurrenceDate = occurrenceKey
          if (!originalOccurrenceDate) {
            showToast(t('modals.eventModal.invalidEventDataEditOccurrence'))
            return
          }

          // A single occurrence takes the master's frame: a RECURRENCE-ID that
          // does not match the DTSTART cannot be matched by other clients
          // (RFC 5545 §3.8.4.4).
          const exceptionStart = inTaskFrame(occStartDateTime)
          const exceptionEnd = inTaskFrame(occEndDateTime)
          const exceptionDue = isTaskMode
            ? dueAllDay
              ? occDateStr
              : inTaskFrame(`${occDateStr}T${taskTime}`)
            : undefined
          const exceptionRecurrenceId = taskFrame
            ? storedInMasterFrame(masterEvent, originalOccurrenceDate)
            : originalOccurrenceDate

          const exceptionEvent: CalendarEvent = {
            ...(selectedStoredEvent?.recurrenceId ? selectedStoredEvent : masterEvent),
            id: selectedStoredEvent?.recurrenceId
              ? selectedStoredEvent.id
              : `${originalEventId}-${originalOccurrenceDate}`,
            uid: masterEvent.uid || masterEvent.id,
            calendarId: masterEvent.calendarId,
            title,
            description: description || undefined,
            location: location || undefined,
            start: exceptionStart,
            end: exceptionEnd,
            isAllDay: isTaskMode ? dueAllDay : isAllDay,
            timezone: eventTimezone,
            recurrence: undefined,
            rruleString: undefined,
            recurrenceId: exceptionRecurrenceId,
            recurrenceMasterId: originalEventId,
            categories: selectedCategories,
            // A VTODO override keeps its task identity and its own DUE; the
            // event-only fields below have no VTODO meaning (see R2.7).
            type: isTaskMode ? 'task' : 'event',
            dueDate: exceptionDue,
            ...taskProgress,
            priority: isTaskMode ? priority : undefined,
            parentTaskId: isTaskMode ? parentTaskId : undefined,
            travelDuration: isTaskMode ? undefined : travelDuration,
            reminders: isTaskMode ? undefined : reminders,
            transparency: isTaskMode ? undefined : transparency,
            sequence: 0,
            relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
            attendees: attendees.length > 0 ? attendees : undefined,
            organizer: savedOrganizer,
            attachments: attachments.length > 0 ? attachments : undefined,
          }

          const occurrenceDate = originalOccurrenceDate.split('T')[0]
          const masterWithoutLegacyExdate = {
            ...masterEvent,
            // RFC 6638 §3.1: every component of one resource names the same
            // organizer, so a first invitation on one occurrence names it on
            // the series too.
            organizer: masterEvent.organizer ?? exceptionEvent.organizer,
            excludedDates: masterEvent.excludedDates?.filter(
              (date) => date.split('T')[0] !== occurrenceDate
            ),
          }
          // Apply the detached override locally first, so the occurrence
          // updates in the grid the instant the modal closes.
          // `saveRecurrenceOverride` writes these same two records on both its
          // success and its offline paths, so doing it early is idempotent —
          // it only moves the visible part of the work off the network.
          updateEvent(masterEvent.id, {
            excludedDates: masterWithoutLegacyExdate.excludedDates,
          })
          addEvent({ ...exceptionEvent, syncStatus: 'pending' })
          recordSelectedPlace(exceptionEvent.id)
          if (attachments.length) saveAttachments(exceptionEvent.id)
          const standalone =
            isTaskMode &&
            exceptionEvent.resourceHref &&
            exceptionEvent.resourceHref !== masterEvent.resourceHref
          networkWrites.push(() =>
            standalone
              ? updateCalDAVEvent(masterEvent.calendarId, exceptionEvent)
              : saveRecurrenceOverride(
                  masterEvent.calendarId,
                  masterWithoutLegacyExdate,
                  exceptionEvent
                )
          )
        } else if (mode === 'future' && originalEventId) {
          // "This and following events": split the series at the current
          // occurrence.  The master event keeps all past occurrences (ending
          // the day before), and a new master event is created for this
          // occurrence onward with the updated properties.
          const masterEvent = events.find((e) => e.id === originalEventId)
          if (!masterEvent) {
            showToast(t('modals.eventModal.masterEventNotFoundSplit'))
            return
          }

          const originalOccurrenceDate = occurrenceKey
          if (!originalOccurrenceDate) {
            showToast(t('modals.eventModal.invalidEventDataSplit'))
            return
          }

          // Update master so it ends immediately before the split occurrence.
          const {
            excludedDates: updatedExcludedDates,
            recurrence: masterRecurrence,
            rruleString: masterRruleString,
          } = buildMasterTruncation(masterEvent, originalOccurrenceDate)

          updateEvent(originalEventId, {
            excludedDates: updatedExcludedDates,
            recurrence: masterRecurrence,
            rruleString: masterRruleString,
          })
          networkWrites.push(() =>
            safeCalDAVUpdate(
              updateCalDAVEvent,
              masterEvent.calendarId,
              {
                ...masterEvent,
                excludedDates: updatedExcludedDates,
                recurrence: masterRecurrence,
                rruleString: masterRruleString,
              },
              {
                excludedDates: updatedExcludedDates,
                recurrence: masterRecurrence,
                rruleString: masterRruleString,
              }
            ).then(() => {})
          )

          // Create the new series starting from the current occurrence
          const newSeriesEvent: CalendarEvent = {
            id: createUuid(),
            calendarId: masterEvent.calendarId,
            title,
            description: description || undefined,
            location: location || undefined,
            start: inTaskFrame(occStartDateTime),
            end: inTaskFrame(occEndDateTime),
            isAllDay: isTaskMode ? dueAllDay : isAllDay,
            timezone: eventTimezone,
            recurrence: effectiveRecurrence,
            rruleString: effectiveRecurrence ? buildRRuleString(effectiveRecurrence) : undefined,
            type: isTaskMode ? 'task' : 'event',
            dueDate: isTaskMode
              ? dueAllDay
                ? occDateStr
                : inTaskFrame(`${occDateStr}T${taskTime}`)
              : undefined,
            ...taskProgress,
            priority: isTaskMode ? priority : undefined,
            parentTaskId: isTaskMode ? parentTaskId : undefined,
            // The split-off series keeps the position the old one had.
            sortOrder: isTaskMode ? masterEvent.sortOrder : undefined,
            travelDuration: isTaskMode ? undefined : travelDuration,
            reminders: isTaskMode ? undefined : reminders,
            transparency: isTaskMode ? undefined : transparency,
            sequence: 0,
            relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
            attendees: attendees.length > 0 ? attendees : undefined,
            organizer: savedOrganizer,
            attachments: attachments.length > 0 ? attachments : undefined,
          }

          addEvent(newSeriesEvent)
          recordSelectedPlace(newSeriesEvent.id)
          if (attachments.length) saveAttachments(newSeriesEvent.id)
          networkWrites.push(async () => {
            try {
              await createCalDAVEvent(masterEvent.calendarId, newSeriesEvent)
            } catch {
              // `createEvent` queues a pending change and marks the event
              // failed; the toast is what tells the user it did.
              showToast(t('modals.eventModal.failedToSyncNewSeries'))
            }
          })
        } else {
          const eventId = originalEventId || selectedEventId
          // Editing the whole series from one occurrence: the form's due date is
          // that occurrence's, so unless the user actually changed it, keep the
          // master's own DUE as the series anchor.
          const masterForSeries = originalEventId
            ? events.find((e) => e.id === originalEventId)
            : undefined
          const seriesDueDate =
            isTaskMode && masterForSeries && dueDate === seededDueDateRef.current
              ? masterForSeries.isAllDay
                ? masterForSeries.dueDate?.split('T')[0] ||
                  format(parseISO(masterForSeries.start), 'yyyy-MM-dd')
                : homeDayKey(
                    toEventInstant(
                      masterForSeries.dueDate ?? masterForSeries.start,
                      masterForSeries.timezone
                    )
                  )
              : dueDate
          const eventStart =
            isTaskMode && seriesDueDate
              ? dueAllDay
                ? `${effectiveTaskStart || seriesDueDate}T${taskTime}`
                : inTaskFrame(`${effectiveTaskStart || seriesDueDate}T${taskTime}`)
              : startDateTime
          const eventEnd =
            isTaskMode && seriesDueDate
              ? dueAllDay
                ? `${seriesDueDate}T${taskEndTime}`
                : inTaskFrame(`${seriesDueDate}T${taskEndTime}`)
              : endDateTime
          // Include time in dueDate for non-all-day tasks so we can display it
          const taskDueDate =
            isTaskMode && seriesDueDate
              ? dueAllDay
                ? seriesDueDate
                : inTaskFrame(`${seriesDueDate}T${taskTime}`)
              : undefined
          updateEvent(eventId!, {
            title,
            description: description || undefined,
            location: location || undefined,
            start: eventStart,
            end: eventEnd,
            isAllDay: isTaskMode ? dueAllDay : isAllDay,
            timezone: eventTimezone,
            calendarId,
            recurrence: effectiveRecurrence,
            // Keep the raw RRULE in step with the structured rule. The
            // serializer prefers `rruleString` when both are present, so a
            // stale one would silently outvote the edit just made.
            rruleString: effectiveRecurrence ? buildRRuleString(effectiveRecurrence) : undefined,
            travelDuration: isTaskMode ? undefined : travelDuration,
            type: isTaskMode ? 'task' : 'event',
            dueDate: taskDueDate,
            ...taskProgress,
            priority: isTaskMode ? priority : undefined,
            parentTaskId: isTaskMode ? parentTaskId : undefined,
            reminders: isTaskMode ? undefined : reminders,
            transparency: isTaskMode ? undefined : transparency,
            categories: selectedCategories,
            relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
            attendees: attendees.length > 0 ? attendees : undefined,
            organizer: savedOrganizer,
            attachments: attachments.length > 0 ? attachments : undefined,
          })
          recordSelectedPlace(eventId!)
          const cascadedTasks =
            isTaskMode && completed && !events.find((event) => event.id === eventId)?.completed
              ? completeTask(eventId!, true)
              : []
          if (attachmentsEdited) saveAttachments(eventId!)
          const existingEvent = events.find((e) => e.id === eventId)
          if (existingEvent) {
            const pushEdit = (): Promise<boolean> =>
              safeCalDAVUpdate(
                updateCalDAVEvent,
                calendarId,
                {
                  ...existingEvent,
                  title,
                  description: description || undefined,
                  location: location || undefined,
                  start: eventStart,
                  end: eventEnd,
                  isAllDay: isTaskMode ? dueAllDay : isAllDay,
                  timezone: eventTimezone,
                  calendarId,
                  recurrence: effectiveRecurrence,
                  rruleString: effectiveRecurrence
                    ? buildRRuleString(effectiveRecurrence)
                    : undefined,
                  travelDuration: isTaskMode ? undefined : travelDuration,
                  type: isTaskMode ? 'task' : 'event',
                  dueDate: taskDueDate,
                  ...taskProgress,
                  priority: isTaskMode ? priority : undefined,
                  parentTaskId: isTaskMode ? parentTaskId : undefined,
                  reminders: isTaskMode ? undefined : reminders,
                  transparency: isTaskMode ? undefined : transparency,
                  categories: selectedCategories,
                  relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
                  attendees: attendees.length > 0 ? attendees : undefined,
                  organizer: savedOrganizer,
                },
                {
                  title,
                  description: description || undefined,
                  location: location || undefined,
                  start: eventStart,
                  end: eventEnd,
                  isAllDay: isTaskMode ? dueAllDay : isAllDay,
                  timezone: eventTimezone,
                  calendarId,
                  recurrence: effectiveRecurrence,
                  rruleString: effectiveRecurrence
                    ? buildRRuleString(effectiveRecurrence)
                    : undefined,
                  travelDuration: isTaskMode ? undefined : travelDuration,
                  type: isTaskMode ? 'task' : 'event',
                  dueDate: taskDueDate,
                  ...taskProgress,
                  priority: isTaskMode ? priority : undefined,
                  parentTaskId: isTaskMode ? parentTaskId : undefined,
                  reminders: isTaskMode ? undefined : reminders,
                  transparency: isTaskMode ? undefined : transparency,
                  categories: selectedCategories,
                  relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
                  attendees: attendees.length > 0 ? attendees : undefined,
                  organizer: savedOrganizer,
                  attachments: attachments.length > 0 ? attachments : undefined,
                }
              )
            networkWrites.push(async () => {
              await pushEdit()
              // Completing a parent task cascades to its subtasks; those are
              // already updated locally, so they only need pushing.
              await Promise.all(
                cascadedTasks
                  .filter((task) => task.id !== eventId)
                  .map((task) => safeCalDAVUpdate(updateCalDAVEvent, task.calendarId, task, {}))
              )
            })
          }
        }
      } else {
        const eventStart =
          isTaskMode && dueDate ? `${effectiveTaskStart || dueDate}T${taskTime}` : startDateTime
        const eventEnd = isTaskMode && dueDate ? `${dueDate}T${taskEndTime}` : endDateTime
        // Include time in dueDate for non-all-day tasks so we can display it
        const taskDueDate =
          isTaskMode && dueDate ? (dueAllDay ? dueDate : `${dueDate}T${taskTime}`) : undefined

        const newEvent: CalendarEvent = {
          id: createUuid(),
          title,
          description: description || undefined,
          location: location || undefined,
          start: eventStart,
          end: eventEnd,
          isAllDay: isTaskMode ? dueAllDay : isAllDay,
          timezone: eventTimezone,
          calendarId,
          recurrence: effectiveRecurrence,
          rruleString: effectiveRecurrence ? buildRRuleString(effectiveRecurrence) : undefined,
          travelDuration: isTaskMode ? undefined : travelDuration,
          type: isTaskMode ? 'task' : 'event',
          dueDate: taskDueDate,
          ...taskProgress,
          priority: isTaskMode ? priority : undefined,
          parentTaskId: isTaskMode ? parentTaskId : undefined,
          // A new subtask lands after its ordered siblings.
          sortOrder:
            isTaskMode && parentTaskId
              ? nextSubtaskSortOrder(getDirectSubtasks(events, parentTaskId))
              : undefined,
          reminders: isTaskMode ? undefined : reminders,
          transparency: isTaskMode ? undefined : transparency,
          categories: selectedCategories,
          relatedTo: relatedTo.length > 0 ? relatedTo : undefined,
          attendees: attendees.length > 0 ? attendees : undefined,
          organizer: savedOrganizer,
          attachments: attachments.length > 0 ? attachments : undefined,
        }
        addEvent(newEvent)
        recordSelectedPlace(newEvent.id)
        // Learn smart defaults from this creation: the calendar chosen and, for
        // timed single-day events, the length picked for this kind of title.
        if (newEvent.title.trim()) {
          let durationMinutes: number | undefined
          if (!newEvent.isAllDay) {
            const diffMs = parseISO(newEvent.end).getTime() - parseISO(newEvent.start).getTime()
            const mins = Math.round(diffMs / 60000)
            if (mins > 0 && mins <= 24 * 60) durationMinutes = mins
          }
          useSmartDefaultsStore
            .getState()
            .record(newEvent.title, newEvent.calendarId, durationMinutes)
        }
        if (attachments.length) saveAttachments(newEvent.id)
        networkWrites.push(() =>
          safeCalDAVUpdate(createCalDAVEvent, calendarId, newEvent, {}).then(() => {})
        )
      }

      setShowRecurrenceDialog(false)
      accepted = true
      if (isTaskMode && completed && !existingEventForMode?.completed) {
        celebrateTask(saveButtonRef.current)
      }
      // The store already has the change, so the calendar shows it before the
      // server has heard a word about it.
      closeModal()
      // Deliberately not awaited: this component is unmounting, so nothing
      // after this point may touch its state. Failures are reported by the
      // CalDAV layer (toast + `syncStatus: 'failed'` on the event) and by the
      // global progress pill, all of which outlive the modal.
      void runNetworkWrites(networkWrites).then(() => {
        if (!committedPlace) return
        const current = useCalendarStore.getState().events.find((e) => e.id === committedPlace!.eventId)
        if (current) useLocationSettingsStore.getState().refreshPlace(committedPlace, current)
      })
    } finally {
      // Released only when the save bailed out (a validation toast), so the
      // user can correct the form and submit again. On the accepted path the
      // guard stays latched until the unmount takes the ref with it.
      if (!accepted) isSavingRef.current = false
    }
  }

  const handleRecurrenceDialogConfirm = (mode: RecurrenceEditMode): void => {
    if (!title.trim()) {
      showToast(t('modals.eventModal.titleRequired'))
      return
    }
    saveEvent(mode)
  }

  const handleDelete = (): void => {
    if (isRecurringEvent) {
      setShowDeleteDialog(true)
      return
    }

    if (!confirmDelete) {
      setConfirmDelete(true)
      setTimeout(() => setConfirmDelete(false), 3000)
      return
    }

    performDelete(existingEventForMode?.recurrenceId ? 'this' : 'all')
  }

  const performDelete = async (mode: RecurrenceEditMode): Promise<void> => {
    if (!isWriter() || staleDraft || !selectedEventId) return
    const ok = await deleteRecurringOccurrence({
      mode,
      clickedEventId: selectedEventId,
      originalEventId,
      events,
      saveRecurrenceOverride,
      deleteEvent,
      addEvent,
      createCalDAVEvent,
      deleteCalDAVEvent,
    })
    if (!ok) return
    setShowDeleteDialog(false)
    closeModal()
  }

  if (!isModalOpen && !isClosing) {
    return null
  }

  const canSave =
    writer &&
    !staleDraft &&
    attachmentsReady &&
    !!title.trim() &&
    !isTimeRangeInvalid &&
    !isCurrentCalendarReadOnly &&
    compatibleCalendars.some((calendar) => calendar.id === calendarId)

  return (
    // A click outside closes the modal at once only while it has no unsaved
    // changes; otherwise it asks what to do with them. Coming back from another
    // tab or app, the click that brings the window back, or a text selection
    // released past the card's edge, lands here and would otherwise throw away
    // what was typed.
    <div
      className={`${styles.modalBackdrop} ${isClosing ? styles.closing : ''}`}
      onClick={isDirty ? () => setShowUnsavedDialog(true) : animateClose}
      data-component="modal-backdrop"
    >
      <motion.div
        ref={dialogRef}
        className={`${styles.modalCard} ${isClosing ? styles.modalClosing : ''}`}
        style={{ y: sheetY }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title || t('modals.eventModal.eventModalFallbackLabel')}
        data-component="modal-card"
      >
        {/* Entrance animation lives entirely on this inner wrapper via plain
            CSS, deliberately with nothing to do with `sheetY`/drag above —
            three straight attempts to drive it off the same motion value
            used for drag (directly, then layout-effect-timed, then via
            framer's own initial/animate) all fought the drag system in some
            way. A plain CSS transform/opacity on a completely separate
            element can't conflict with anything. */}
        {(!writer || staleDraft) && <TabDraft stale={staleDraft} />}
        <div
          className={styles.modalEntrance}
          data-component="modal-entrance"
          inert={!writer && !staleDraft}
        >
          <div className={styles.modalBand} data-component="modal-band" />
          <div className={styles.sheetDragRegion}>
            <div className={styles.dragHandle} aria-hidden="true" />
            <div className={styles.modalHeader}>
              {isTaskMode ? (
                <label className={styles.taskStatusPicker}>
                  <span aria-hidden="true">
                    {
                      { 'NEEDS-ACTION': '○', 'IN-PROCESS': '◐', COMPLETED: '✓', CANCELLED: '⊘' }[
                        taskStatus
                      ]
                    }
                  </span>
                  <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
                    <path d="M2 4l3 3 3-3" stroke="currentColor" fill="none" />
                  </svg>
                  <select
                    data-component="task-status"
                    aria-label={t('ui.task.status')}
                    value={taskStatus}
                    onChange={(e) => setTaskStatus(e.target.value as TaskStatus)}
                  >
                    <option value="NEEDS-ACTION">○ {t('ui.task.open')}</option>
                    <option value="IN-PROCESS">◐ {t('ui.task.progress')}</option>
                    <option value="COMPLETED">✓ {t('surface.completed')}</option>
                    <option value="CANCELLED">⊘ {t('ui.task.cancelled')}</option>
                  </select>
                </label>
              ) : (
                <button
                  type="button"
                  className={styles.titleEditIcon}
                  onClick={() => titleInputRef.current?.focus()}
                  aria-label={t('modals.eventModal.focusTitleInput')}
                >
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
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                  </svg>
                </button>
              )}
              <div className={styles.titleInputWrapper}>
                <input
                  ref={titleInputRef}
                  type="text"
                  placeholder={
                    isTaskMode
                      ? t('modals.eventModal.taskTitlePlaceholder')
                      : t('modals.eventModal.eventTitlePlaceholder')
                  }
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  onKeyDown={handleTitleKeyDown}
                  className={styles.modalTitle}
                  data-component="event-title-input"
                  form={formId}
                  required
                  onInvalid={(e) => {
                    e.preventDefault()
                    showToast(t('modals.eventModal.titleRequired'))
                  }}
                />
                {showSuggestions && (
                  <div className={styles.titleSuggestions}>
                    {titleSuggestions.map((ev, i) => (
                      <button
                        key={ev.id}
                        type="button"
                        className={`${styles.suggestionItem} ${i === highlightedIndex ? styles.suggestionItemActive : ''}`}
                        onClick={() => applySuggestion(ev)}
                      >
                        <span className={styles.suggestionTitle}>{ev.title}</span>
                        {ev.description && (
                          <span className={styles.suggestionDesc}>{ev.description}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                {nlpSuggestion && !showSuggestions && (
                  <button
                    type="button"
                    className={styles.nlpChip}
                    onClick={() => applyNlpSuggestion(nlpSuggestion)}
                    data-component="nlp-suggestion"
                  >
                    <span className={styles.nlpChipIcon} aria-hidden="true">
                      ✨
                    </span>
                    <span className={styles.nlpChipText}>
                      {nlpSuggestion.isAllDay
                        ? formatDisplayDate(nlpSuggestion.startDate, 'EEE, MMM d')
                        : formatDisplayDate(nlpSuggestion.startDate, 'EEE, MMM d · h:mm a')}
                      {nlpSuggestion.recurrence ? t('modals.eventModal.nlpChipRepeats') : ''}
                    </span>
                    <kbd className={styles.nlpChipKbd}>Tab</kbd>
                  </button>
                )}
              </div>
              <button
                className={styles.modalClose}
                onClick={animateClose}
                aria-label={t('common:actions.close')}
              >
                ×
              </button>
            </div>
          </div>
          <hr className={styles.modalDivider} />
          <form
            key={`${selectedEventId}-${selectedDate}-${selectedEventType}`}
            id={formId}
            onClick={(e) => {
              // Close suggestions when clicking outside the suggestions dropdown
              if (!(e.target as HTMLElement).closest(`.${styles.titleSuggestions}`)) {
                setTitleSuggestions([])
              }
            }}
            onSubmit={handleSubmit}
            className={styles.modalBody}
            data-component="modal-body"
          >
            <div ref={scrollRef} className={styles.modalScroll} data-component="modal-scroll">
              <div className={styles.modalGroup}>
                {isTaskMode && (
                  <TaskFormFields
                    dueDate={dueDate}
                    onDueDateChange={(date) => {
                      setDueDate(date)
                      if (!date) {
                        setDueAllDay(true)
                        setTaskStartDate('')
                      }
                    }}
                    startDate={taskStartDate}
                    onStartDateChange={setTaskStartDate}
                    dueTime={dueTime}
                    onDueTimeChange={setDueTime}
                    dueAllDay={dueAllDay}
                    onDueAllDayChange={setDueAllDay}
                    priority={priority}
                    onPriorityChange={setPriority}
                    parentTaskId={parentTaskId}
                    parentTasks={parentTaskOptions}
                    onParentTaskChange={setParentTaskId}
                    subtasks={subtasks}
                    onToggleSubtask={handleSubtaskToggle}
                    rootTaskId={selectedEventId ?? undefined}
                    rootTaskTitle={title}
                    taskHasSubtasks={taskCollapse.hasSubtasks}
                    taskIsCollapsed={taskCollapse.isCollapsed}
                    taskDescendantCount={taskCollapse.descendantCount}
                    onToggleTaskSubtasks={taskCollapse.toggleTask}
                    readOnly={isCurrentCalendarReadOnly}
                    readOnlyTaskIds={readOnlyTaskIds}
                    recurrence={{
                      recurring: recurring && recurrenceAllowed,
                      onRecurringChange: setRecurring,
                      disabledReason: taskRecurrenceDisabledReason,
                      recurrence,
                      onRecurrenceChange: (freq) => {
                        setRecurrence(freq)
                        if (freq !== 'weekly' && freq !== 'monthly' && freq !== 'yearly') {
                          setByWeekday([])
                        }
                        if (freq !== 'monthly' && freq !== 'yearly') {
                          setByMonthDay([])
                          setByMonth([])
                          setByDayOrdinals([])
                        }
                      },
                      interval,
                      onIntervalChange: setInterval,
                      byWeekday,
                      onByWeekdayChange: setByWeekday,
                      byMonthDay,
                      onByMonthDayChange: setByMonthDay,
                      byMonth,
                      onByMonthChange: setByMonth,
                      byDayOrdinals,
                      onByDayOrdinalsChange: setByDayOrdinals,
                      endCondition,
                      onEndConditionChange: setEndCondition,
                      endOnDate,
                      onEndOnDateChange: setEndOnDate,
                      endAfterCount,
                      onEndAfterCountChange: setEndAfterCount,
                    }}
                    onOpenSubtask={(taskId) => openModal(undefined, undefined, taskId, 'task')}
                    onAddSubtask={
                      selectedEventId
                        ? () =>
                            openModal(
                              undefined,
                              undefined,
                              undefined,
                              'task',
                              undefined,
                              selectedEventId
                            )
                        : undefined
                    }
                  />
                )}

                {draftEnd > draftStart && draftEnd - draftStart <= 31 * 86400000 && (
                  <OverlapHint start={draftStart} end={draftEnd} zone={formZone} travel={travelDuration}
                    exclude={originalEventId ?? selectedEventId}
                    onPick={(start,end) => {
                      const [date, time] = start.split('T')
                      const [until, finish] = end.split('T')
                      setStartDate(date)
                      setStartTime(time)
                      setEndDate(until)
                      handleEndTimeChange(finish)
                    }} />
                )}
                {!isTaskMode && (
                  <EventFormFields
                    formTimezone={formZone}
                    homeTimezone={homeZone}
                    onFormTimezoneChange={setFormTimezone}
                    showTimezone={isEditing || newEventTimezoneOpen}
                    onTimezoneToggle={
                      isEditing ? undefined : () => setNewEventTimezoneOpen((open) => !open)
                    }
                    isAllDay={isAllDay}
                    onIsAllDayChange={setIsAllDay}
                    startDate={startDate}
                    onStartDateChange={setStartDate}
                    startTime={startTime}
                    onStartTimeChange={setStartTime}
                    endDate={endDate}
                    onEndDateChange={setEndDate}
                    endTime={endTime}
                    onEndTimeChange={handleEndTimeChange}
                    recurring={recurring}
                    onRecurringChange={setRecurring}
                    recurrence={recurrence}
                    onRecurrenceChange={(freq) => {
                      setRecurrence(freq)
                      // Clear weekday/month selections that don't apply to the new frequency
                      if (freq !== 'weekly' && freq !== 'monthly' && freq !== 'yearly') {
                        setByWeekday([])
                      }
                      if (freq !== 'monthly' && freq !== 'yearly') {
                        setByMonthDay([])
                        setByMonth([])
                        setByDayOrdinals([])
                      }
                    }}
                    interval={interval}
                    onIntervalChange={setInterval}
                    byWeekday={byWeekday}
                    onByWeekdayChange={setByWeekday}
                    byMonthDay={byMonthDay}
                    onByMonthDayChange={setByMonthDay}
                    byMonth={byMonth}
                    onByMonthChange={setByMonth}
                    byDayOrdinals={byDayOrdinals}
                    onByDayOrdinalsChange={setByDayOrdinals}
                    endCondition={endCondition}
                    onEndConditionChange={setEndCondition}
                    endOnDate={endOnDate}
                    onEndOnDateChange={setEndOnDate}
                    endAfterCount={endAfterCount}
                    onEndAfterCountChange={setEndAfterCount}
                    travelDuration={travelDuration}
                    onTravelDurationChange={setTravelDuration}
                    reminders={reminders}
                    onRemindersChange={setReminders}
                    remindersMuted={remindersMuted}
                    transparency={transparency}
                    onTransparencyChange={setTransparency}
                    relatedTo={relatedTo}
                    onRelatedToChange={setRelatedTo}
                    candidateEvents={candidateEvents}
                    attachments={attachments}
                    onAttachmentsChange={(files) => {
                      setAttachments(files)
                      setAttachmentsEdited(true)
                    }}
                    attachmentsReadOnly={!writer || staleDraft || !attachmentsReady}
                    attendees={attendees}
                    onAttendeesChange={setAttendees}
                    organizer={organizer}
                    editingEvent={existingEventForMode ?? undefined}
                    startIso={
                      isAllDay
                        ? `${startDate}T00:00:00`
                        : parseFormWall(`${startDate}T${startTime}:00`).toISOString()
                    }
                    endIso={
                      isAllDay
                        ? `${endDate}T23:59:59`
                        : parseFormWall(`${endDate}T${endTime}:00`).toISOString()
                    }
                    excludeEventId={originalEventId ?? selectedEventId ?? undefined}
                    onDraftChange={setHasDraft}
                  />
                )}
              </div>

              <div className={styles.modalGroup}>
                <div className={styles.modalRow2}>
                  <div className={styles.modalField}>
                    <label htmlFor="event-location-input">{t('modals.eventModal.location')}</label>
                    <LocationPicker
                      id="event-location-input"
                      placeholder={t('modals.eventModal.addLocationPlaceholder')}
                      value={location}
                      events={events}
                      onChange={(value, place) => {
                        selectedPlaceRef.current = place
                        setLocation(value)
                      }}
                      data-component="event-location-input"
                    />
                  </div>

                  <div className={styles.modalField}>
                    <label htmlFor="calendar-select">{t('modals.eventModal.calendar')}</label>
                    <select
                      id="calendar-select"
                      value={calendarId}
                      onChange={(e) => handleCalendarChange(e.target.value)}
                      className={styles.modalSelect}
                      data-component="event-calendar-select"
                      disabled={isCurrentCalendarReadOnly}
                    >
                      {isCurrentCalendarReadOnly &&
                        !compatibleCalendars.some((cal) => cal.id === calendarId) && (
                          <option value={calendarId}>
                            {t('modals.eventModal.readOnlyOption', {
                              name: calendars.find((c) => c.id === calendarId)?.name,
                            })}
                          </option>
                        )}
                      {compatibleCalendars.map((cal) => (
                        <option key={cal.id} value={cal.id}>
                          {cal.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {isCurrentCalendarReadOnly && (
                  <p className={styles.readOnlyNotice} data-component="readonly-calendar-notice">
                    {t('modals.eventModal.readOnlyCalendarNotice')}
                  </p>
                )}
              </div>

              <div className={styles.modalGroup}>
                {categories.length > 0 && (
                  <div className={styles.modalRow2}>
                    <div className={styles.categoriesContainer}>
                      <div className={styles.categoriesLabel}>
                        {t('modals.eventModal.categories')}
                      </div>
                      <div className={styles.categoriesList}>
                        {categories.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            aria-pressed={selectedCategories.includes(cat.name)}
                            className={`${styles.categoryChip} ${
                              selectedCategories.includes(cat.name)
                                ? styles.categoryChipSelected
                                : ''
                            }`}
                            onClick={() => {
                              if (selectedCategories.includes(cat.name)) {
                                setSelectedCategories(
                                  selectedCategories.filter((name) => name !== cat.name)
                                )
                              } else {
                                setSelectedCategories([...selectedCategories, cat.name])
                              }
                            }}
                          >
                            <span
                              className={styles.categoryChipDot}
                              style={{ backgroundColor: cat.color }}
                            />
                            {cat.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {!showDescription ? (
                  <button
                    type="button"
                    className={styles.modalAddDesc}
                    onClick={() => setShowDescription(true)}
                  >
                    {t('modals.eventModal.addDescription')}
                  </button>
                ) : (
                  <div className={styles.modalField}>
                    <div className={styles.fieldHeader}>
                      <label className={styles.label}>{t('modals.eventModal.description')}</label>
                      <button
                        type="button"
                        className={styles.removeFieldButton}
                        aria-label={t('modals.eventModal.removeDescription')}
                        onClick={() => {
                          setShowDescription(false)
                          setDescription('')
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <textarea
                      placeholder={t('modals.eventModal.addDescriptionPlaceholder')}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className={`${styles.modalInput} ${styles.modalTextarea}`}
                      data-component="event-description-input"
                      rows={3}
                    />
                  </div>
                )}
              </div>
            </div>

            <div className={styles.modalFooter} data-component="modal-footer">
              {writer && !staleDraft && isEditing && !isCurrentCalendarReadOnly && (
                <button
                  type="button"
                  className={`${styles.modalDelete} ${confirmDelete ? styles.modalDeleteConfirm : ''}`}
                  onClick={handleDelete}
                >
                  {confirmDelete
                    ? t('modals.eventModal.confirmDelete')
                    : t('modals.eventModal.delete')}
                </button>
              )}
              <div className={styles.modalActions}>
                <div className={styles.modalActionsLeft}>
                  <button type="button" className={styles.modalCancel} onClick={animateClose}>
                    {t('common:actions.cancel')}
                  </button>
                  {writer && !staleDraft && eventActions.length > 0 && (
                    <div className={styles.actionsMenuWrap}>
                      <button
                        type="button"
                        className={styles.actionsMenuBtn}
                        onClick={() => setActionsMenuOpen((open) => !open)}
                        onBlur={(e) => {
                          // Stay open while focus moves onto one of its own items.
                          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) {
                            setActionsMenuOpen(false)
                          }
                        }}
                        aria-label={t('modals.eventModal.eventActions')}
                        aria-haspopup="menu"
                        aria-expanded={actionsMenuOpen}
                        title={t('modals.eventModal.eventActions')}
                        data-component="event-actions-menu-btn"
                      >
                        <svg
                          aria-hidden="true"
                          width="16"
                          height="16"
                          viewBox="0 0 16 16"
                          fill="none"
                        >
                          <circle cx="3.5" cy="8" r="1.4" fill="currentColor" />
                          <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                          <circle cx="12.5" cy="8" r="1.4" fill="currentColor" />
                        </svg>
                      </button>
                      {actionsMenuOpen && (
                        <div
                          className={styles.actionsMenu}
                          role="menu"
                          data-component="event-actions-menu"
                        >
                          {eventActions.map((action) => (
                            <button
                              key={action.dataComponent}
                              type="button"
                              role="menuitem"
                              className={styles.actionsMenuItem}
                              data-component={action.dataComponent}
                              onClick={() => {
                                action.onClick()
                                setActionsMenuOpen(false)
                              }}
                            >
                              {action.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <button
                  ref={saveButtonRef}
                  type="submit"
                  className={styles.modalSave}
                  disabled={!canSave}
                  data-component="modal-save"
                >
                  {/* No in-flight state: the save is applied locally and the
                      modal closes on the same tick, with the global progress
                      pill carrying the server write from there. */}
                  <span>
                    {isEditing ? t('modals.eventModal.save') : t('modals.eventModal.create')}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </motion.div>

      <RecurrenceDialog
        isOpen={showRecurrenceDialog}
        onClose={() => setShowRecurrenceDialog(false)}
        onConfirm={handleRecurrenceDialogConfirm}
        cancellingTask={isTaskMode && taskStatus === 'CANCELLED'}
        seriesOnly={
          isTaskMode &&
          taskStatus === 'CANCELLED' &&
          getCalendar(calendarId)?.taskCompletionMode === 'rolling'
        }
        isTask={isTaskMode}
      />

      <UnsavedChangesDialog
        isOpen={showUnsavedDialog}
        canSave={canSave}
        onKeepEditing={() => setShowUnsavedDialog(false)}
        onDiscard={() => {
          setShowUnsavedDialog(false)
          animateClose()
        }}
        onSave={() => {
          setShowUnsavedDialog(false)
          saveButtonRef.current?.click()
        }}
      />

      <DeleteDialog
        isOpen={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={performDelete}
        isTask={isTaskMode}
      />
    </div>
  )
}
