import { eventLastDay } from '@/features/calendar/lib/multiDayFragments'
import { isoWeekForRow } from '@/features/calendar/lib/weekNumber'
import { send, type Action, type EditorValues, type Model, type Scope } from './miniBridge'
import { editDraft, editTarget, openEditor, type Editing } from './miniEdit'
import { buildEventUpdates, saveEventEdit } from '@/features/calendar/lib/eventEdits'
import { deleteEventWithUndo } from '@/lib/deleteWithUndo'
import { extractOriginalEventId, findEventById } from '@/lib/events'
import { deleteRecurringOccurrence } from '@/lib/recurrenceDelete'
import { useEffect, useEffectEvent, useState } from 'react'
import { addDays, addMonths, format, parseISO, startOfMonth, startOfWeek } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { parseNaturalLanguage } from '@/features/nlp'
import { quickAddToItem } from '@/features/commandPalette/hooks/useCommandPalette'
import { formatDisplayDate, formatEventTime, toEventInstant } from '@/lib/datetime'
import { homeDayKey } from '@/lib/homeTimezone'
import { useWindowEffects } from './windowEffects'

const key = (date: Date): string => format(date, 'yyyy-MM-dd')
// The owner computes the view; only display data crosses to the popup.
export default function MiniCalendar(): null {
  const { t } = useTranslation(['calendar', 'common'])
  const [date, setDate] = useState(() => parseISO(homeDayKey(new Date())))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [added, setAdded] = useState<string>()
  const [editing, setEditing] = useState<Editing>()
  const weekStartsOn = useSettingsStore((s) => s.firstDayOfWeek)
  const showWeekNumbers = useSettingsStore((s) => s.showWeekNumbersInSidebar)
  const effect = useWindowEffects((s) => s.mini)
  const clock = useSettingsStore((s) => s.timeFormat)
  const calendars = useCalendarStore((s) => s.calendars)
  const stored = useCalendarStore((s) => s.events)
  const range = useCalendarStore((s) => s.getEventsForDateRange)
  const { createEvent, updateEvent, deleteEvent, saveRecurrenceOverride } = useCalDAV()
  const start = startOfWeek(startOfMonth(date), { weekStartsOn })
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const events = range(key(start), key(addDays(start, 48)), true)
    .filter((e) => e.type !== 'journal')
    .map((e) => ({
      event: e,
      day: e.isAllDay ? e.start.slice(0, 10) : homeDayKey(toEventInstant(e.start, e.timezone)),
      last: e.isAllDay ? e.end.slice(0, 10) : homeDayKey(eventLastDay(e)),
      color: calendars.find((c) => c.id === e.calendarId)?.color,
    }))
    .sort((a, b) => a.event.start.localeCompare(b.event.start))
  // Keep the full grid's dots, but only list events overlapping these seven local dates.
  const firstDay = key(date)
  const afterWeek = key(addDays(date, 7))
  const upcoming = events.filter((e) => e.last >= firstDay && e.day < afterWeek)
  const save = async (draft: string): Promise<void> => {
    if (!draft.trim() || busy) return
    setBusy(true)
    try {
      const qa = parseNaturalLanguage(draft, { defaultDate: new Date(date) })
      const { addEvent, openModal } = useCalendarStore.getState()
      let id: string | undefined
      const result = await quickAddToItem(
        qa,
        draft,
        calendars,
        (event) => {
          id = event.id
          addEvent(event)
        },
        createEvent,
        openModal
      ).onSelect()
      if (!result?.success) {
        setMessage(result?.message ?? '')
        return
      }
      // Show the day it landed on, which a typed date can put far from here.
      const day = qa.isAllDay ? key(qa.startDate) : homeDayKey(qa.startDate)
      setDate(parseISO(day))
      setMessage(`${result.message} · ${formatDisplayDate(parseISO(day), 'PPP')}`)
      setAdded(id)
      send({ saved: draft })
    } finally {
      setBusy(false)
    }
  }
  // A new recurring entry is listed under its occurrence ids.
  const addedItem = added
    ? upcoming.find((e) => e.event.id === added || e.event.id.startsWith(`${added}-`))
    : undefined
  const editorId = editing && findEventById(stored, editing.id) ? editing.id : undefined
  const edit = (id: string): void => {
    const item = events.find((e) => e.event.id === id)
    setEditing(item && openEditor(item.event, useCalendarStore.getState().events))
  }
  const finish = (text: string, title: string, unsynced?: boolean, day?: string): void => {
    setEditing(undefined)
    if (day) setDate(parseISO(day))
    setMessage(
      unsynced ? t('collections.editor.unsynced') : t(`collections.editor.${text}`, { title })
    )
  }
  const update = async (id: string, values: EditorValues, scope: Scope): Promise<void> => {
    if (busy || editing?.id !== id || editing.readOnly) return
    const target = editTarget(editing, useCalendarStore.getState().events)
    if (!target) {
      setEditing(undefined)
      setMessage(t('collections.editor.gone'))
      return
    }
    // The whole series keeps its own dates.
    const kept =
      editing.recurring && scope === 'all'
        ? { ...values, date: editing.seed.date, endDate: editing.seed.endDate }
        : values
    const draft = editDraft(editing, kept, target.event)
    const updates = buildEventUpdates(target.event, target.occurrence, draft)
    if (!updates) {
      setMessage(t('modals.eventPreview.endMustBeAfterStart'))
      return
    }
    setBusy(true)
    try {
      const result = await saveEventEdit(target, updates, editing.recurring ? scope : undefined, {
        saveRecurrenceOverride,
        updateCalDAVEvent: updateEvent,
        createCalDAVEvent: createEvent,
      })
      if (result.error) setMessage(result.error)
      else finish('saved', draft.title, result.unsynced, draft.date)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (id: string, scope: Scope): Promise<void> => {
    if (busy || editing?.id !== id || editing.readOnly) return
    const { events: fresh, addEvent, deleteEvent: removeEvent } = useCalendarStore.getState()
    const event = findEventById(fresh, id)
    if (!event) {
      setEditing(undefined)
      setMessage(t('collections.editor.gone'))
      return
    }
    setBusy(true)
    try {
      if (editing.recurring || event.recurrenceId) {
        const originalEventId = extractOriginalEventId(id)
        const done = await deleteRecurringOccurrence({
          mode: event.recurrenceId ? 'this' : scope,
          clickedEventId: id,
          originalEventId,
          events: fresh,
          saveRecurrenceOverride,
          deleteEvent: removeEvent,
          addEvent,
          createCalDAVEvent: createEvent,
          deleteCalDAVEvent: deleteEvent,
        })
        if (!done) return
      } else {
        deleteEventWithUndo({
          event,
          deleteEvent: removeEvent,
          addEvent,
          createCalDAVEvent: createEvent,
          deleteCalDAVEvent: deleteEvent,
        })
      }
      finish('deleted', event.title)
    } finally {
      setBusy(false)
    }
  }
  const publish = useEffectEvent(() => {
    const css = getComputedStyle(document.documentElement)
    const model: Model = {
      effect,
      month: formatDisplayDate(date, 'MMMM yyyy'),
      date: key(date),
      heading: formatDisplayDate(date, 'PPPP'),
      weekdays: days.slice(0, 7).map((d) => formatDisplayDate(d, 'EEE')),
      weekNumbers: showWeekNumbers
        ? Array.from({ length: days.length / 7 }, (_, row) => {
            const number = isoWeekForRow(days[row * 7])
            return { number, label: t('views.year.weekNumber', { number }) }
          })
        : undefined,
      labels: {
        mini: t('collections.mini'),
        previous: t('common:actions.previous'),
        next: t('common:actions.next'),
        today: t('common:actions.today'),
        expand: t('collections.open'),
        close: t('common:actions.close'),
        input: t('modals.quickAdd.placeholderSimple'),
        edit: t('common:actions.edit'),
        back: t('collections.editor.back'),
        title: t(
          editing?.task
            ? 'modals.eventModal.taskTitlePlaceholder'
            : 'modals.eventModal.eventTitlePlaceholder'
        ),
        start: t('modals.eventForm.start'),
        startTime: t('modals.eventForm.startTime'),
        end: t('modals.eventForm.end'),
        endTime: t('modals.eventForm.endTime'),
        dueDate: t('ui.task.dueDate'),
        dueTime: t('ui.task.dueTime'),
        location: t('modals.eventModal.location'),
        description: t('modals.eventModal.description'),
        readOnly: t('modals.eventModal.readOnlyCalendarNotice'),
        applyTo: t('collections.editor.applyTo'),
        this: t('modals.deleteDialog.thisOnly', { context: editing?.task ? 'task' : 'event' }),
        future: t('modals.deleteDialog.thisAndFollowing', {
          context: editing?.task ? 'task' : 'event',
        }),
        all: t('modals.deleteDialog.all', { context: editing?.task ? 'task' : 'event' }),
        save: t('modals.eventModal.save'),
        cancel: t('modals.eventModal.cancel'),
        delete: t('modals.eventModal.delete'),
        confirmDelete: t('modals.eventModal.confirmDelete'),
      },
      theme: Object.fromEntries(
        ['--ink', '--panel', '--accent', '--line', '--color-scrollbar', '--color-scrollbar-hover']
          .map((k) => [k, css.getPropertyValue(k)])
          // Native date and time fields follow this.
          .concat([['colorScheme', css.colorScheme]])
          .filter(([, v]) => v.trim())
      ),
      days: days.map((d) => ({
        id: key(d),
        number: d.getDate(),
        muted: d.getMonth() !== date.getMonth(),
        colors: events
          .filter((e) => e.day <= key(d) && e.last >= key(d))
          .slice(0, 3)
          .map((e) => e.color),
      })),
      agenda: upcoming.map(({ event, day, color }, i) => ({
        id: event.id,
        heading:
          day > key(date) && day !== upcoming[i - 1]?.day
            ? formatDisplayDate(parseISO(day), 'PPPP')
            : '',
        time: event.isAllDay ? '' : formatEventTime(event.start, event.timezone, clock),
        title: event.title,
        color,
      })),
      busy,
      message,
      added: addedItem?.event.id,
      editor:
        editing && editorId
          ? {
              id: editorId,
              heading: t(
                editing.task ? 'collections.editor.editTask' : 'collections.editor.editEvent'
              ),
              task: editing.task,
              recurring: editing.recurring,
              readOnly: editing.readOnly,
              values: editing.seed,
            }
          : undefined,
    }
    send(model)
  })
  useEffect(() => {
    publish()
  })
  const receive = useEffectEvent((action: Action) => {
    if (action.type !== 'ready') {
      setMessage('')
      setAdded(undefined)
    }
    switch (action.type) {
      case 'ready':
        publish()
        break
      case 'select':
        setDate(parseISO(action.value))
        break
      case 'next':
        setDate((d) => addMonths(d, 1))
        break
      case 'previous':
        setDate((d) => addMonths(d, -1))
        break
      case 'today':
        setDate(parseISO(homeDayKey(new Date())))
        break
      case 'save':
        void save(action.value)
        break
      case 'edit':
        edit(action.value)
        break
      case 'cancel':
        setEditing(undefined)
        break
      case 'update':
        void update(action.id, action.values, action.scope)
        break
      case 'delete':
        void remove(action.id, action.scope)
        break
    }
  })
  useEffect(() => {
    const listener = (e: Event) => receive((e as CustomEvent<Action>).detail)
    window.addEventListener('calino-message', listener)
    return () => window.removeEventListener('calino-message', listener)
  }, [])
  return null
}
