import { useMemo, useCallback, useState, useEffect } from 'react'
import { format } from 'date-fns'
import { useNavigate } from 'react-router'
import { visibleTaskRecords } from '@/lib/taskStatus'
import i18n from '@/lib/i18n'
import { formatDisplayDate } from '@/lib/datetime'
import {
  useCalendarStore,
  selectOpenModal,
  selectOpenJournalModal,
  selectAddEvent,
  selectEvents,
  selectCalendars,
  selectSetCurrentView,
  selectSetCurrentDate,
} from '@/store/calendarStore'
import { useSettingsStore, selectThemeMode, selectUpdateSettings } from '@/store/settingsStore'
import { makeDefaultReminders } from '@/lib/notifications'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { createCommandRegistry, type Command } from '../commands'
import { parseNaturalLanguage } from '@/features/nlp'
import {
  displayOccurrence,
  materializeOccurrence,
  nextOpenOccurrence,
  resolveRRuleString,
} from '@/lib/occurrenceExpansion'
import { indexTaskOverrides, taskOverridesFor } from '@/lib/openTasks'
import { describeRecurrence } from '@/lib/recurrence'
import { createUuid } from '@/lib/uuid'
import { showToast } from '@/lib/toast'
import {
  EMPTY_COMMAND_PALETTE_FILTER,
  getFilteredEvents,
  type CommandPaletteFilter,
} from '../lib/eventFilters'
import type {
  CommandPaletteItem,
  CommandPaletteItemGroup,
  ParsedInput,
  EventResult,
  CalendarResult,
  QuickAddResult,
  ExecuteResult,
} from '../types'
import type { Calendar, CalendarEvent } from '@/types'

// Static lookup data — moved outside component to avoid re-creation on every render
const PURE_DATE_KEYWORDS = [
  'today',
  'tomorrow',
  'yesterday',
  'next week',
  'last week',
  'next month',
  'last month',
  'next year',
  'last year',
  'this weekend',
  'next weekend',
]

/** How many matching events the palette shows. */
const MAX_EVENT_RESULTS = 5

/** Matches scanned per displayed row, leaving room for series de-duplication. */
const CANDIDATE_OVERSCAN = 4

const DAY_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

interface UseCommandPaletteProps {
  isOpen: boolean
  toggleSidebar?: () => void
  sidebarOpen?: boolean
}

const t = (key: string, opts?: Record<string, unknown>): string =>
  i18n.t(`commands:${key}`, opts ?? {})

function categoryToGroup(category: string): CommandPaletteItemGroup {
  if (category === 'event') return 'event'
  if (category === 'actions') return 'actions'
  if (category === 'settings') return 'settings'
  return 'navigation'
}

export function useCommandPalette({ isOpen, toggleSidebar, sidebarOpen }: UseCommandPaletteProps): {
  query: string
  setQuery: (q: string) => void
  items: CommandPaletteItem[]
  executeSelected: (index?: number) => Promise<ExecuteResult | undefined>
  parseInput: (query: string) => ParsedInput
  filter: CommandPaletteFilter
  setIncludedTerms: (terms: string[]) => void
  setLocation: (location: string) => void
  setExcludedKeywords: (keywords: string[]) => void
  setFromDate: (date: string) => void
  setToDate: (date: string) => void
  resetFilters: () => void
  enterFilterMode: () => void
  toggleFilterForm: () => void
  resetPalette: () => void
  isFilterMode: boolean
  isFilterFormVisible: boolean
  filteredResultCount: number
  activeFilterCount: number
  invalidDateRange: boolean
  filteredResults: EventResult[]
} {
  const navigate = useNavigate()
  const [query, setQueryState] = useState('')
  const [filter, setFilterState] = useState<CommandPaletteFilter>(EMPTY_COMMAND_PALETTE_FILTER)
  const [isFilterMode, setIsFilterMode] = useState(false)
  const [isFilterFormVisible, setIsFilterFormVisible] = useState(false)

  const setQuery = useCallback((q: string) => {
    setQueryState(q)
  }, [])

  const setIncludedTerms = useCallback((terms: string[]) => {
    setFilterState((current) => ({ ...current, terms }))
  }, [])
  const setLocation = useCallback((location: string) => {
    setFilterState((current) => ({ ...current, location }))
  }, [])
  const setExcludedKeywords = useCallback((excludedKeywords: string[]) => {
    setFilterState((current) => ({ ...current, excludedKeywords }))
  }, [])
  const setFromDate = useCallback((fromDate: string) => {
    setFilterState((current) => ({ ...current, fromDate }))
  }, [])
  const setToDate = useCallback((toDate: string) => {
    setFilterState((current) => ({ ...current, toDate }))
  }, [])
  const resetFilters = useCallback(() => {
    setFilterState(EMPTY_COMMAND_PALETTE_FILTER)
  }, [])
  const enterFilterMode = useCallback(() => {
    const handoff = query.trim()
    setFilterState((current) =>
      handoff && current.terms.length === 0 ? { ...current, terms: [handoff] } : current
    )
    setQueryState('')
    setIsFilterMode(true)
    setIsFilterFormVisible(true)
  }, [query])
  const toggleFilterForm = useCallback(() => {
    setIsFilterFormVisible((visible) => !visible)
  }, [])
  const resetPalette = useCallback(() => {
    setFilterState(EMPTY_COMMAND_PALETTE_FILTER)
    setIsFilterMode(false)
    setIsFilterFormVisible(false)
  }, [])

  useEffect(() => {
    if (!isOpen) {
      setFilterState(EMPTY_COMMAND_PALETTE_FILTER)
      setIsFilterMode(false)
      setIsFilterFormVisible(false)
    }
  }, [isOpen])
  const setCurrentView = useCalendarStore(selectSetCurrentView)
  const setCurrentDate = useCalendarStore(selectSetCurrentDate)
  const openModal = useCalendarStore(selectOpenModal)
  const openJournalModal = useCalendarStore(selectOpenJournalModal)
  const addEvent = useCalendarStore(selectAddEvent)
  const events = useCalendarStore(selectEvents)
  const calendars = useCalendarStore(selectCalendars)

  const themeMode = useSettingsStore(selectThemeMode)
  const updateSettings = useSettingsStore(selectUpdateSettings)
  const caldavDebugMode = useSettingsStore((state) => state.caldavDebugMode)

  const { syncAll, createEvent: createCalDAVEvent } = useCalDAV()

  const timeFormat = useSettingsStore((state) => state.timeFormat)
  const useCategoryColors = useSettingsStore((state) => state.useCategoryColors)
  const journalEnabled = useSettingsStore((state) => state.journalEnabled)
  const contactsEnabled = useSettingsStore((state) => state.contactsEnabled)
  const showWeekNumbersInSidebar = useSettingsStore((state) => state.showWeekNumbersInSidebar)
  const agendaBelowMonthEnabled = useSettingsStore((state) => state.agendaBelowMonthEnabled)

  const commands = useMemo(() => {
    return createCommandRegistry({
      navigate,
      setCurrentView,
      setCurrentDate,
      openModal,
      openJournalModal,
      themeMode,
      caldavDebugMode,
      timeFormat,
      useCategoryColors,
      journalEnabled,
      contactsEnabled,
      showWeekNumbersInSidebar,
      agendaBelowMonthEnabled,
      sidebarOpen,
      toggleSidebar,
      updateSettings,
      triggerSync: syncAll,
    })
  }, [
    navigate,
    setCurrentView,
    setCurrentDate,
    openModal,
    openJournalModal,
    themeMode,
    caldavDebugMode,
    timeFormat,
    useCategoryColors,
    journalEnabled,
    contactsEnabled,
    showWeekNumbersInSidebar,
    agendaBelowMonthEnabled,
    sidebarOpen,
    toggleSidebar,
    updateSettings,
    syncAll,
  ])

  const parseInput = useCallback((input: string): ParsedInput => {
    const trimmed = input.trim().toLowerCase()

    if (!trimmed) {
      return { type: 'empty', raw: input }
    }

    // Explicit command prefix
    if (trimmed.startsWith('>')) {
      const cmd = trimmed.slice(1).trim()
      return { type: 'command', raw: input, command: cmd }
    }

    // Explicit navigation prefix
    if (trimmed.startsWith('@')) {
      const ref = trimmed.slice(1).trim()
      return { type: 'navigation', raw: input, dateRef: ref }
    }

    // Parse once and reuse it for both the event-intent check below and the
    // quick-add result (see the nlpResult memo), so the relatively expensive
    // chrono parse runs a single time per keystroke instead of twice.
    const nlp = parseNaturalLanguage(input)

    // Signals that the phrase carries explicit event structure.
    const hasTimeIndicator =
      /\bat\s+\d|\bat\s+noon|\bat\s+midnight|\bat\s+lunch|\bat\s+dinner|\d{1,2}\s*(am|pm)|\d{1,2}:\d{2}/.test(
        trimmed
      )
    const hasDurationIndicator = /for\s+\d+\s*(min|hour|hr)/.test(trimmed)
    const hasLocationIndicator = /\bat\s+(?!\d|noon|midnight|lunch|dinner)/.test(trimmed)
    const hasEventStructure =
      hasTimeIndicator || hasDurationIndicator || hasLocationIndicator || nlp.isTask

    // A non-empty title that chrono produced from the phrase (and that doesn't
    // start with a navigation verb) is a "bare event" — e.g. a single noun like
    // "lunch", "gym", or "meeting", or a phrase like "team offsite".
    const NAVIGATION_VERBS = /^(go|show|open|navigate|view|switch|take me)\b/i
    const isEventTitle =
      !!nlp.title && nlp.title !== 'New Event' && !NAVIGATION_VERBS.test(nlp.title)

    // True only when the whole input is a date/navigation reference (a bare
    // month/day/year name, "next monday", "march 2024", "june 15", …). A
    // month/day name *embedded* in an event phrase ("pay rent may 1st",
    // "team meeting next monday", "may I have a meeting") must NOT count —
    // those are events, not navigation.
    const isPureDateNavigation = (value: string): boolean => {
      for (const keyword of PURE_DATE_KEYWORDS) {
        if (value === keyword || value.startsWith(keyword + ' ')) return true
      }
      if (/^\d{4}$/.test(value)) return true
      if (
        /^(?:next|last|this|on|the)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(
          value
        )
      )
        return true
      // Prefix matching so a half-typed name still navigates while the user
      // types ("thur" → thursday, "dece" → december). Only ever fires for a
      // value SHORTER than the name, so an event phrase that merely starts
      // with a month/day word ("may I have a meeting") can't match here.
      for (const day of DAY_NAMES) {
        if (value === day || value === day.slice(0, 3) || day.startsWith(value)) return true
      }
      if (
        /^(?:next|last|this|on|the)?\s*(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{1,2}(?:st|nd|rd|th)?|\s+\d{4})?$/i.test(
          value
        )
      )
        return true
      if (
        /^\d{1,2}(?:st|nd|rd|th)?\s+of\s+(january|february|march|april|may|june|july|august|september|october|november|december)$/i.test(
          value
        )
      )
        return true
      for (const month of MONTH_NAMES) {
        if (value === month || value === month.slice(0, 3) || month.startsWith(value)) return true
      }
      return false
    }

    // 1) Explicit event structure always wins — even if a navigation verb leads
    //    the phrase ("go to gym at 5pm"). The confidence gate keeps false
    //    positives like "call at 555-1234" (a phone number) from matching.
    if (hasEventStructure && (nlp.confidence > 0.6 || nlp.isTask)) {
      return { type: 'quick-add', raw: input, nlp }
    }

    // 2) A pure date reference navigates. This runs before the bare-event check
    //    so "march", "monday", "2027" still navigate and aren't turned into
    //    all-day events.
    if (isPureDateNavigation(trimmed)) {
      return { type: 'navigation', raw: input, dateRef: trimmed }
    }

    // 3) Otherwise a non-empty event title is a quick-add: bare nouns
    //    ("lunch"/"gym"/"meeting"), task prefixes, or any event phrase. This
    //    runs AFTER the pure-date guard so a month/day name inside an event
    //    phrase never misroutes to navigation.
    if (isEventTitle) {
      return { type: 'quick-add', raw: input, nlp }
    }

    // Default: search
    return { type: 'search', raw: input }
  }, [])

  // Memoize NLP result once per query — reuse the parse from parseInput rather
  // than re-running the parser a second time.
  const nlpResult = useMemo(() => {
    if (!query.trim()) return null
    const parsed = parseInput(query)
    if (parsed.type === 'quick-add' && parsed.nlp) {
      const nlp = parsed.nlp
      return nlp.title && nlp.title !== 'New Event' ? nlp : null
    }
    return null
  }, [query, parseInput])

  const searchableEvents = useMemo(() => visibleTaskRecords(events), [events])
  const taskOverrides = useMemo(() => indexTaskOverrides(searchableEvents), [searchableEvents])
  const searchEvents = useCallback(
    (searchQuery: string): EventResult[] => {
      if (!searchQuery.trim()) return []

      const lowerQuery = searchQuery.toLowerCase()
      // Explicit loop with an early exit rather than .filter().slice(0, 5):
      // filter runs the whole corpus to completion before slicing, so on a
      // large calendar every keystroke scanned every event and allocated two
      // lowercased strings per event.
      //
      // The cap is a multiple of what we display because matches still have to
      // survive series de-duplication below; overshooting a little is cheaper
      // than scanning the whole calendar.
      const matches: CalendarEvent[] = []
      for (const event of searchableEvents) {
        if (
          event.title.toLowerCase().includes(lowerQuery) ||
          event.location?.toLowerCase().includes(lowerQuery)
        ) {
          matches.push(event)
          if (matches.length === MAX_EVENT_RESULTS * CANDIDATE_OVERSCAN) break
        }
      }

      // A detached override is a separate event in the store, so an edited
      // occurrence matched alongside its own series and showed up as a second,
      // near-identical row. Drop it when its master matched too — the series
      // row already stands for it. An override that no longer resembles the
      // series (a renamed occurrence, matching on its own) keeps its row.
      const matchedIds = new Set(matches.map((event) => event.id))

      const now = new Date()
      const results: EventResult[] = []
      for (const event of matches) {
        if (
          event.taskStatus !== 'CANCELLED' &&
          event.recurrenceMasterId &&
          matchedIds.has(event.recurrenceMasterId)
        )
          continue

        // Use the same unfinished occurrence as Tasks, even when it is past due.
        let shape = null
        if (event.taskStatus !== 'CANCELLED' && !event.recurrenceId && resolveRRuleString(event)) {
          if (event.type === 'task') {
            shape = nextOpenOccurrence(event, taskOverridesFor(event, taskOverrides))
          }
          shape ??= displayOccurrence(event, now)
        }
        const occurrence = shape ? materializeOccurrence(event, shape) : undefined
        results.push({
          id: occurrence?.id ?? event.id,
          title:
            event.taskStatus === 'CANCELLED'
              ? i18n.t('calendar:ui.task.cancelled') + ' · ' + event.title
              : event.title,
          start: occurrence?.dueDate ?? occurrence?.start ?? event.start,
          calendarId: event.calendarId,
          isAllDay: event.isAllDay,
          type: event.type,
          recurrence: shape ? describeRecurrence(event) : undefined,
        })
        if (results.length === MAX_EVENT_RESULTS) break
      }
      return results
    },
    [searchableEvents, taskOverrides]
  )

  const searchCalendars = useCallback(
    (searchQuery: string): CalendarResult[] => {
      if (!searchQuery.trim()) return []

      const lowerQuery = searchQuery.toLowerCase()
      return calendars
        .filter((cal) => cal.name.toLowerCase().includes(lowerQuery))
        .slice(0, 3)
        .map((cal) => ({
          id: cal.id,
          name: cal.name,
          color: cal.color,
        }))
    },
    [calendars]
  )

  const filteredData = useMemo(
    () =>
      isOpen
        ? getFilteredEvents(searchableEvents, filter)
        : { matches: [], invalidDateRange: false },
    [searchableEvents, filter, isOpen]
  )

  const filteredResults = useMemo(
    () =>
      filteredData.matches.map(({ event, occurrence }) => {
        const calendar = calendars.find((candidate) => candidate.id === event.calendarId)
        const seriesEvent = event.recurrenceMasterId
          ? events.find((candidate) => candidate.id === event.recurrenceMasterId)
          : event
        const hasRecurrence = Boolean(seriesEvent && resolveRRuleString(seriesEvent))
        const displayStart =
          event.type === 'task'
            ? occurrence
              ? (materializeOccurrence(event, occurrence).dueDate ?? occurrence.occStartStr)
              : (event.dueDate ?? event.start)
            : (occurrence?.occStartStr ?? event.start)
        return {
          id: event.recurrenceMasterId
            ? event.id
            : occurrence
              ? `${event.id}-${occurrence.occKey}`
              : event.id,
          title:
            event.taskStatus === 'CANCELLED'
              ? i18n.t('calendar:ui.task.cancelled') + ' · ' + event.title
              : event.title,
          start: displayStart,
          calendarId: event.calendarId,
          isAllDay: event.isAllDay,
          type: event.type,
          description: event.description,
          location: event.location,
          calendarName: calendar?.name,
          calendarColor: calendar?.color,
          recurrence: hasRecurrence && seriesEvent ? describeRecurrence(seriesEvent) : undefined,
          highlightTerms: filter.terms,
        }
      }),
    [calendars, events, filter.terms, filteredData.matches]
  )

  const activeFilterCount =
    filter.terms.length +
    (filter.location.trim() ? 1 : 0) +
    filter.excludedKeywords.length +
    (filter.fromDate ? 1 : 0) +
    (filter.toDate ? 1 : 0)

  // Build the items list. cmdk's fuzzy filter operates on item.value.
  const items = useMemo((): CommandPaletteItem[] => {
    if (isFilterMode) {
      return filteredResults.map((event) => eventToItem(event, openModal, openJournalModal))
    }

    // Empty query: top 8 default commands
    if (!query.trim()) {
      return commands.slice(0, 8).map(commandToItem)
    }

    const parsed = parseInput(query)

    // Union of commands + matched events + matched calendars. Shared by the
    // quick-add and search branches so typing a bare event noun still finds
    // existing items by name.
    const buildSearchUnion = (): CommandPaletteItem[] => {
      const lowerQuery = query.toLowerCase()
      const commandItems = commands
        .filter((cmd) => {
          const labelMatch = cmd.label.toLowerCase().includes(lowerQuery)
          const keywordMatch = cmd.keywords.some((kw) => kw.toLowerCase().includes(lowerQuery))
          const descText =
            typeof cmd.description === 'function' ? cmd.description() : cmd.description
          const descMatch = descText?.toLowerCase().includes(lowerQuery)
          return labelMatch || keywordMatch || descMatch
        })
        .map(commandToItem)
      const eventItems = searchEvents(query).map((event) =>
        eventToItem(event, openModal, openJournalModal)
      )
      const calendarItems = searchCalendars(query).map((cal) => calendarToItem(cal, navigate))

      return [...commandItems, ...calendarItems, ...eventItems]
    }

    // Direct navigation: synthesize a "Go to ..." item
    if (parsed.type === 'navigation') {
      const dateRef = parsed.dateRef || query
      // `parsed.nlp` is only attached on the quick-add branches, and `dateRef`
      // is frequently a substring of the query rather than the whole of it, so
      // the navigation branch always parses the reference itself.
      const parsedDate = parseNaturalLanguage(dateRef)
      const navCmd: Command = {
        id: 'nav-quick',
        label: t('palette.goTo', { dateRef }),
        description: formatDisplayDate(parsedDate.startDate, 'EEEE, d MMMM yyyy'),
        category: 'navigation',
        keywords: ['navigate', 'go', 'date', dateRef],
        icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5.5 1.5v2M10.5 1.5v2"/></svg>',
        action: () => {
          setCurrentDate(format(parsedDate.startDate, 'yyyy-MM-dd'))
          if (
            parsedDate.startDate.getMonth() !== new Date().getMonth() ||
            parsedDate.startDate.getFullYear() !== new Date().getFullYear()
          ) {
            setCurrentView('month')
          }
          return t('palette.navigatedTo', {
            date: formatDisplayDate(parsedDate.startDate, 'EEEE, d MMMM yyyy'),
          })
        },
      }
      return [commandToItem(navCmd)]
    }

    // Quick-add: offer the parsed event/task, but ALSO surface any existing
    // events/calendars/commands that match the text. A bare noun like "lunch"
    // is now an event, yet "Standup" should still find an existing "Standup"
    // series — showing both keeps creation and search from being mutually
    // exclusive.
    if (parsed.type === 'quick-add') {
      const quickAddItem: CommandPaletteItem[] =
        nlpResult && nlpResult.title
          ? [
              quickAddToItem(
                {
                  title: nlpResult.title,
                  startDate: nlpResult.startDate,
                  endDate: nlpResult.endDate ?? undefined,
                  location: nlpResult.location,
                  isAllDay: nlpResult.isAllDay,
                  isTask: nlpResult.isTask,
                  confidence: nlpResult.confidence,
                  recurrence: nlpResult.recurrence,
                },
                query,
                calendars,
                addEvent,
                createCalDAVEvent,
                openModal
              ),
            ]
          : []
      return [...quickAddItem, ...buildSearchUnion()]
    }

    // Explicit `>` command prefix: show only commands, let cmdk filter
    if (parsed.type === 'command') {
      const filter = (parsed.command || query).replace(/^>/, '').toLowerCase()
      return commands
        .filter((cmd) => {
          const labelMatch = cmd.label.toLowerCase().includes(filter)
          const keywordMatch = cmd.keywords.some((kw) => kw.toLowerCase().includes(filter))
          // Description may be a function for live date-dependent text; resolve
          // it for filter matching.
          const descText =
            typeof cmd.description === 'function' ? cmd.description() : cmd.description
          const descMatch = descText?.toLowerCase().includes(filter)
          return labelMatch || keywordMatch || descMatch
        })
        .slice(0, 8)
        .map(commandToItem)
    }

    // Search/command: union of all commands + matched events + matched calendars.
    // We do our own filtering since cmdk's fuzzy filter is too aggressive.
    return buildSearchUnion()
  }, [
    query,
    commands,
    parseInput,
    nlpResult,
    searchEvents,
    searchCalendars,
    setCurrentDate,
    setCurrentView,
    calendars,
    addEvent,
    createCalDAVEvent,
    openModal,
    openJournalModal,
    navigate,
    isFilterMode,
    filteredResults,
  ])

  const executeSelected = useCallback(
    async (index?: number) => {
      const executeIndex = index ?? 0
      const selected = items[executeIndex]
      if (!selected) return { success: false, message: '' }
      return selected.onSelect()
    },
    [items]
  )

  return {
    query,
    setQuery,
    items,
    executeSelected,
    parseInput,
    filter,
    setIncludedTerms,
    setLocation,
    setExcludedKeywords,
    setFromDate,
    setToDate,
    resetFilters,
    enterFilterMode,
    toggleFilterForm,
    resetPalette,
    isFilterMode,
    isFilterFormVisible,
    filteredResultCount: filteredResults.length,
    activeFilterCount,
    invalidDateRange: filteredData.invalidDateRange,
    filteredResults,
  }
}

// --- builders ---

function commandToItem(cmd: Command): CommandPaletteItem {
  // Description may be a function (for live date-dependent text); resolve it
  // for the cmdk `value` field so it participates in fuzzy matching.
  const descText = typeof cmd.description === 'function' ? cmd.description() : cmd.description
  return {
    id: cmd.id,
    value: `${cmd.label} ${cmd.keywords.join(' ')} ${descText ?? ''}`,
    group: categoryToGroup(cmd.category),
    keywords: cmd.keywords,
    shortcut: cmd.shortcut,
    onSelect: async () => {
      const message = cmd.action()
      return { success: true, message: message ?? '' }
    },
    data: cmd,
    itemType: 'command',
  }
}

function eventToItem(
  event: EventResult,
  openModal: (date?: string, endDate?: string, eventId?: string) => void,
  openJournalModal: (date: string, startInCompose?: boolean) => void
): CommandPaletteItem {
  return {
    id: `event-${event.id}`,
    value: `${event.title} ${new Date(event.start).toLocaleString()}`,
    group: event.type === 'journal' ? 'journal' : event.type === 'task' ? 'task' : 'event',
    keywords: [],
    onSelect: async () => {
      if (event.type === 'journal') {
        // Journal entries live in the journal day modal — the event modal
        // can't render one (it filters journals out of its own lookup).
        // That modal is keyed by day, not by entry id.
        openJournalModal(event.start.split('T')[0])
      } else {
        openModal(event.start, undefined, event.id)
      }
      return { success: true, message: t('palette.opened', { title: event.title }) }
    },
    data: event,
    itemType: 'event',
  }
}

function calendarToItem(cal: CalendarResult, navigate: (path: string) => void): CommandPaletteItem {
  return {
    id: `cal-${cal.id}`,
    value: cal.name,
    group: 'calendars',
    keywords: [],
    onSelect: async () => {
      navigate(`/settings?tab=calendars&calendar=${cal.id}`)
      return { success: true, message: t('palette.openedCalendar', { name: cal.name }) }
    },
    data: cal,
    itemType: 'calendar',
  }
}

export function quickAddToItem(
  qa: QuickAddResult,
  rawInput: string,
  calendars: Calendar[],
  addEvent: (event: CalendarEvent) => void,
  createCalDAVEvent: (calendarId: string, event: CalendarEvent) => Promise<unknown>,
  openModal: (date?: string, endDate?: string, eventId?: string) => void
): CommandPaletteItem {
  return {
    id: `qa-${qa.title}-${qa.startDate.toISOString()}`,
    value: `${rawInput} ${qa.title} ${qa.location ?? ''} ${qa.isAllDay ? 'all day' : ''}`,
    group: 'quick-add',
    keywords: [rawInput, qa.title, qa.location ?? ''].filter(Boolean),
    onSelect: async () => {
      const defaultCalendar = calendars.find((calendar) => calendar.isDefault) ?? calendars[0]
      // All-day events are read by their date text, so a UTC conversion would
      // move them a day. Store the local date, as the event form does.
      const stored = (date: Date): string =>
        qa.isAllDay ? format(date, "yyyy-MM-dd'T'00:00:00") : date.toISOString()

      if (qa.isTask) {
        const writableTaskCalendars = calendars.filter(
          (calendar) =>
            !calendar.readOnly &&
            (!calendar.supportedComponents || calendar.supportedComponents.includes('VTODO'))
        )
        const preferred = writableTaskCalendars.find(
          (calendar) => calendar.id === defaultCalendar?.id
        )
        // The palette saves immediately, unlike the creation form. If the
        // default cannot store tasks, do not silently write to another account.
        const destination =
          preferred ?? writableTaskCalendars.find((calendar) => calendar.id === 'default')
        if (!destination) {
          const message = writableTaskCalendars.length
            ? t('palette.chooseTaskCalendar')
            : i18n.t('calendar:views.week.noTaskCalendar')
          showToast(message)
          return { success: false, message }
        }
        const calendarId = destination.id
        const newEvent = {
          id: createUuid(),
          calendarId,
          title: qa.title,
          location: qa.location,
          start: stored(qa.startDate),
          end: stored(qa.endDate ?? qa.startDate),
          isAllDay: qa.isAllDay,
          type: 'task' as const,
          dueDate: format(qa.startDate, 'yyyy-MM-dd'),
          // Same as the event branch below: the row shows a ↻ badge for
          // "water plants every monday", so the saved task has to actually
          // repeat rather than quietly becoming a one-off.
          ...(qa.recurrence ? { recurrence: { ...qa.recurrence, isAllDay: qa.isAllDay } } : {}),
        }
        addEvent(newEvent)
        try {
          await createCalDAVEvent(calendarId, newEvent)
        } catch {
          // error already handled by useCalDAV
        }
        return {
          success: true,
          message: preferred
            ? t('palette.createdTask', { title: qa.title })
            : t('palette.createdTaskInCalendar', { title: qa.title, calendar: destination.name }),
          linkText: t('palette.open'),
          onLinkClick: () => openModal(undefined, undefined, newEvent.id),
        }
      }

      const calendarId = defaultCalendar?.id || 'default'
      const newEvent = {
        id: createUuid(),
        calendarId,
        title: qa.title,
        location: qa.location,
        start: stored(qa.startDate),
        end: stored(qa.endDate ?? qa.startDate),
        isAllDay: qa.isAllDay,
        // Quick-add skips the modal, so seed the default reminder here — the
        // setting means "what a new event starts with", however it was made.
        reminders: makeDefaultReminders(useSettingsStore.getState().defaultReminderMinutes),
        // Same reasoning for recurrence: "gym every other day" parses a rule,
        // and with no modal in the way this is the only place it can be
        // attached. `isAllDay` is mirrored onto the rule because the RRULE
        // serializer picks the UNTIL form from it (see RecurrenceRule).
        ...(qa.recurrence ? { recurrence: { ...qa.recurrence, isAllDay: qa.isAllDay } } : {}),
      }
      addEvent(newEvent)
      try {
        await createCalDAVEvent(calendarId, newEvent)
      } catch {
        // error already handled by useCalDAV
      }
      return {
        success: true,
        message: t('palette.createdEvent', { title: qa.title }),
        linkText: t('palette.open'),
        onLinkClick: () => openModal(undefined, undefined, newEvent.id),
      }
    },
    data: qa,
    itemType: 'quick-add',
  }
}
