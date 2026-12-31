import { TodayAnnouncement } from '@/features/releases/TodayAnnouncement'
import type { JSX } from 'react'
import { useMemo, useState, useRef, useEffect, useCallback } from 'react'
import { Link, useNavigate } from 'react-router'
import { createPortal } from 'react-dom'
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { SidebarCalendarRow } from './SidebarCalendarRow'
import { isoWeekForRow } from '../lib/weekNumber'
import { AnimatePresence, motion, useMotionValue } from 'framer-motion'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useDrawerDrag } from '@/hooks/useDrawerDrag'
import { ContextMenu } from '@/components/common/ContextMenu'
import { ChevronLeft, ChevronRight } from '@/components/common/icons'
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  addMonths,
  subMonths,
  parseISO,
} from 'date-fns'
import { CALENDAR_COLORS, config, TOAST_DURATION_MS } from '@/config'
import { isHomeToday, useHomeTimezone } from '@/lib/homeTimezone'
import {
  classifySyncError,
  shortSyncErrorMessage,
  syncErrorReason,
} from '@/features/caldav/client/errorMessages'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { getMonthNames, getNarrowWeekdayLabels } from './weekdayLabels'
import { useTabWriter } from '@/hooks/useTabWriter'
import { deferEdit, isWriter, requestEditing } from '@/lib/tabSession'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { useUpdateCheck } from '@/hooks/useUpdateCheck'
import { showToast } from '@/lib/toast'
import { exportCalendarIcs } from '@/lib/icsExport'
import { AddCalendarModal } from './AddCalendarModal'
import { SyncStatusIndicator } from './SyncStatusIndicator'
import { SubscribeCalendarModal } from './SubscribeCalendarModal'
import { useWebcalSubscriptions } from '@/features/webcal/hooks/useWebcalSubscriptions'
import { CreateCalendarModal } from './CreateCalendarModal'
import { EditCalendarSettingsModal } from './EditCalendarSettingsModal'
import { DeleteCalendarDialog } from './DeleteCalendarDialog'
import { EmptyState } from '@/components/common/EmptyState'
import { MiniTasksSection } from './MiniTasksSection'
import { useTranslation } from 'react-i18next'
import i18n from '@/lib/i18n'
import { formatDisplayDate } from '@/lib/datetime'
import { yearComesFirst, formatYearHeading } from '@/lib/datePatterns'
import styles from './Sidebar.module.css'

let hasAutoSyncedCalendars = false
const CALENDAR_COLOR_PRESETS = [...CALENDAR_COLORS.slice(0, 4), '#7B1FA2']

/**
 * The machine-readable reason tail of a "changed locally, but …" toast, when
 * one is available. The local edit already succeeded, so this only exists to
 * explain why the server didn't get it — without pasting a raw `TypeError`
 * into the sentence. `null` means no specific reason could be determined, and
 * the caller falls back to a whole generic sentence instead.
 */
function serverFailureReason(error: unknown): string | null {
  if (!(error instanceof Error)) return null
  return syncErrorReason(classifySyncError(error.message), error.message)
}

interface SidebarProps {
  isOpen?: boolean
  onClose?: () => void
  isCollapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

export function Sidebar({
  isOpen = false,
  onClose,
  isCollapsed: controlledCollapsed,
  onCollapsedChange,
}: SidebarProps): JSX.Element {
  const { t } = useTranslation(['calendar', 'common'])
  useHomeTimezone()
  const prefersReducedMotion = useReducedMotion()
  const [internalCollapsed, setInternalCollapsed] = useState(false)
  const isCollapsed = controlledCollapsed ?? internalCollapsed
  const setIsCollapsed = onCollapsedChange ?? setInternalCollapsed
  const [isCompact, setIsCompact] = useState(
    typeof window !== 'undefined' ? window.innerWidth <= 950 : false
  )
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [showYearDropdown, setShowYearDropdown] = useState(false)
  const [showMonthDropdown, setShowMonthDropdown] = useState(false)
  const [miniDate, setMiniDate] = useState<Date | null>(null)
  const [miniDateInitialized, setMiniDateInitialized] = useState(false)
  const showYearDropdownRef = useRef(showYearDropdown)
  const showMonthDropdownRef = useRef(showMonthDropdown)
  const [isTasksExpanded, setIsTasksExpanded] = useState(false)
  const hasInitializedTasksExpandedRef = useRef(false)
  const syncAllRequestRef = useRef<Promise<void> | null>(null)
  const [isCalendarsExpanded, setIsCalendarsExpanded] = useState(false)
  const [isCategoriesExpanded, setIsCategoriesExpanded] = useState(false)
  const [colorPickerCalendarId, setColorPickerCalendarId] = useState<string | null>(null)
  const [syncingCalendarId, setSyncingCalendarId] = useState<string | null>(null)
  const [isSyncingAll, setIsSyncingAll] = useState(false)
  const [syncStatus, setSyncStatus] = useState<Record<string, 'success' | 'error'>>({})
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    calendarId: string
    trigger: HTMLInputElement | null
  } | null>(null)
  const [showSubscribeCalendar, setShowSubscribeCalendar] = useState(false)
  const [addCalendarMenu, setAddCalendarMenu] = useState<{ x: number; y: number } | null>(null)
  const [showCreateCalendar, setShowCreateCalendar] = useState(false)
  const [createCalendarAccountId, setCreateCalendarAccountId] = useState<string | null>(null)
  const [showDeleteCalendar, setShowDeleteCalendar] = useState(false)
  const [settingsCalendarId, setSettingsCalendarId] = useState<string | null>(null)
  const [deleteCalendarId, setDeleteCalendarId] = useState<string | null>(null)
  const [deleteCalendarName, setDeleteCalendarName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const colorPickerRef = useRef<HTMLDivElement>(null)
  const currentDate = useCalendarStore((state) => state.currentDate)
  const setCurrentDate = useCalendarStore((state) => state.setCurrentDate)
  const calendars = useCalendarStore((state) => state.calendars)
  const reorderCalendar = useCalendarStore((state) => state.reorderCalendar)
  const calendarSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const categories = useCalendarStore((state) => state.categories)
  const selectedCategoryIds = useCalendarStore((state) => state.selectedCategoryIds)
  const toggleCategoryFilter = useCalendarStore((state) => state.toggleCategoryFilter)
  const toggleCalendarVisibility = useCalendarStore((state) => state.toggleCalendarVisibility)
  const isolateCalendar = useCalendarStore((state) => state.isolateCalendar)
  const restoreCalendarVisibility = useCalendarStore((state) => state.restoreCalendarVisibility)
  const isCalendarIsolated = useCalendarStore((state) => state.calendarVisibilitySnapshot !== null)
  const updateCalendar = useCalendarStore((state) => state.updateCalendar)
  const deleteCalendar = useCalendarStore((state) => state.deleteCalendar)
  const useCategoryColors = useSettingsStore((state) => state.useCategoryColors)
  const updateSettings = useSettingsStore((state) => state.updateSettings)
  const sidebarWidth = useSettingsStore((state) => state.sidebarWidth)
  const firstDayOfWeek = useSettingsStore((state) => state.firstDayOfWeek)
  const showWeekNumbersInSidebar = useSettingsStore((state) => state.showWeekNumbersInSidebar)
  const hideCompletedTasksInMonthView = useSettingsStore(
    (state) => state.hideCompletedTasksInMonthView
  )
  const showAddCalendar = useCalendarStore((state) => state.showAddCalendar)
  const setShowAddCalendar = useCalendarStore((state) => state.setShowAddCalendar)
  const writer = useTabWriter()
  const globalSyncStatus = useCalDAVSyncStore((state) => state.status)
  const {
    accounts,
    syncAccount,
    syncState,
    updateCalendar: updateCalDAVCalendar,
    deleteCalendarFromServer,
  } = useCalDAV()
  const { addSubscription, updateSubscription } = useWebcalSubscriptions()
  const navigate = useNavigate()

  const settingsCalendar = settingsCalendarId
    ? calendars.find((calendar) => calendar.id === settingsCalendarId)
    : undefined
  // Sync can remove the open calendar. Forget its id so rediscovery won't reopen Settings.
  if (settingsCalendarId && !settingsCalendar) setSettingsCalendarId(null)

  const accountIds = useMemo(
    () => [
      ...new Set([
        ...accounts.map((account) => account.id),
        ...calendars.flatMap((calendar) => calendar.accountId ?? []),
      ]),
    ],
    [accounts, calendars]
  )

  const syncAllAccounts = useCallback(async (): Promise<void> => {
    // One account failing must not prevent the rest from syncing: runSyncAccount
    // reports the failure through syncState and rethrows, so catch here, keep
    // going, and surface a combined error only after every account had its turn.
    const errors: string[] = []
    for (const accountId of accountIds) {
      try {
        await syncAccount(accountId)
      } catch (err) {
        console.warn(`[CalDAV] Sync failed for account ${accountId}:`, err)
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (errors.length > 0) {
      throw new Error(errors.join('; '))
    }
  }, [accountIds, syncAccount])

  const runSyncAll = useCallback((): Promise<void> => {
    if (syncAllRequestRef.current) return syncAllRequestRef.current
    const request = syncAllAccounts().finally(() => {
      syncAllRequestRef.current = null
    })
    syncAllRequestRef.current = request
    return request
  }, [syncAllAccounts])

  const handleSyncAll = async (): Promise<void> => {
    if (accountIds.length === 0 || isSyncingAll) return
    if (!isWriter() && !(await requestEditing())) return
    if (globalSyncStatus === 'syncing') {
      showToast(t('views.sidebar.calendarsAlreadySyncing'))
      return
    }
    // A manual request made before the mount effect runs becomes the initial
    // sync, avoiding a duplicate request for the same accounts.
    hasAutoSyncedCalendars = true
    setIsSyncingAll(true)
    try {
      await runSyncAll()
      showToast(t('views.sidebar.allCalendarsSynced'))
    } catch (error) {
      showToast(
        error instanceof Error
          ? shortSyncErrorMessage(classifySyncError(error.message), error.message)
          : t('views.sidebar.failedToSyncCalendars')
      )
    } finally {
      setIsSyncingAll(false)
    }
  }

  useEffect(() => {
    if (!writer || !isWriter() || hasAutoSyncedCalendars || accountIds.length === 0) return
    hasAutoSyncedCalendars = true
    runSyncAll().catch((error) => {
      console.warn('[CalDAV] Automatic calendar sync failed:', error)
    })
  }, [accountIds.length, runSyncAll, writer])

  // Initialize miniDate from the store on first render
  useEffect(() => {
    if (!miniDateInitialized) {
      setMiniDate(parseISO(currentDate))
      setMiniDateInitialized(true)
    }
  }, [currentDate, miniDateInitialized])

  useEffect(() => {
    if (!hasInitializedTasksExpandedRef.current) {
      const events = useCalendarStore.getState().events
      if (events.length > 0) {
        setIsTasksExpanded(events.some((e) => e.type === 'task' && !e.completed && e.taskStatus !== 'CANCELLED'))
        hasInitializedTasksExpandedRef.current = true
      }
    }
  })

  const effectiveMiniDate = miniDate ?? parseISO(currentDate)

  const handleSyncCalendar = async (calendarId: string, accountId?: string): Promise<void> => {
    if (!isWriter() && !(await requestEditing())) return
    if (!accountId || syncingCalendarId) return
    // Same guard handleSyncAll applies: a per-calendar sync must not overlap a
    // sync-all already in flight for the same account.
    if (globalSyncStatus === 'syncing') {
      showToast(t('views.sidebar.calendarsAlreadySyncing'))
      return
    }
    setSyncingCalendarId(calendarId)
    setSyncStatus((prev) => {
      const { [calendarId]: _, ...rest } = prev // eslint-disable-line @typescript-eslint/no-unused-vars
      return rest
    })
    try {
      await syncAccount(accountId)
      setSyncStatus((prev) => ({ ...prev, [calendarId]: 'success' }))
      setTimeout(() => {
        setSyncStatus((prev) => {
          const { [calendarId]: _, ...rest } = prev // eslint-disable-line @typescript-eslint/no-unused-vars
          return rest
        })
      }, TOAST_DURATION_MS)
    } catch {
      setSyncStatus((prev) => ({ ...prev, [calendarId]: 'error' }))
      setTimeout(() => {
        setSyncStatus((prev) => {
          const { [calendarId]: _, ...rest } = prev // eslint-disable-line @typescript-eslint/no-unused-vars
          return rest
        })
      }, 3000)
    } finally {
      setSyncingCalendarId(null)
    }
  }

  const handleContextMenu = (e: React.MouseEvent<HTMLLabelElement>, calendarId: string): void => {
    e.preventDefault()
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      calendarId,
      trigger: e.currentTarget.querySelector('input[type="checkbox"]'),
    })
  }

  const closeContextMenu = (): void => {
    setContextMenu(null)
  }

  const currentYear = new Date().getFullYear()
  const years = Array.from({ length: 11 }, (_, i) => currentYear - 5 + i)
  const months = getMonthNames()

  const handleMonthClick = (): void => {
    setShowMonthDropdown(!showMonthDropdown)
  }

  const handleMonthSelect = (monthIndex: number): void => {
    const newDate = new Date(effectiveMiniDate.getFullYear(), monthIndex, 1)
    setMiniDate(newDate)
    setShowMonthDropdown(false)
  }

  const handleYearClick = (): void => {
    setShowYearDropdown(!showYearDropdown)
  }

  const handleYearSelect = (year: number): void => {
    const newDate = new Date(effectiveMiniDate.getFullYear(), effectiveMiniDate.getMonth(), 1)
    newDate.setFullYear(year)
    setMiniDate(newDate)
    setShowYearDropdown(false)
  }

  useEffect(() => {
    showYearDropdownRef.current = showYearDropdown
  }, [showYearDropdown])

  useEffect(() => {
    showMonthDropdownRef.current = showMonthDropdown
  }, [showMonthDropdown])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent): void => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowYearDropdown(false)
        setShowMonthDropdown(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleStartRename = (id: string, name: string): void => {
    if (deferEdit(() => handleStartRename(id, name))) return
    setEditingId(id)
    setEditName(name)
    setTimeout(() => inputRef.current?.select(), 0)
  }

  const handleFinishRename = async (): Promise<void> => {
    if (editingId && editName.trim()) {
      const newName = editName.trim()
      const calendar = calendars.find((c) => c.id === editingId)

      // The local rename is authoritative and persists immediately (same as
      // color changes). We don't roll it back when the server push fails —
      // reverting the name the user just typed is hostile, and many CalDAV
      // servers reject displayname PROPPATCH outright.
      updateCalendar(editingId, { name: newName })

      // Best-effort: push the new name to the CalDAV server. On failure keep
      // the local rename and just surface the problem.
      if (calendar?.accountId) {
        try {
          await updateCalDAVCalendar(editingId, { name: newName })
        } catch (error) {
          const reason = serverFailureReason(error)
          showToast(
            reason
              ? t('views.sidebar.renamedLocallyButFailedReason', { reason })
              : t('views.sidebar.renamedLocallyButFailed')
          )
        }
      }
    }
    setEditingId(null)
    setEditName('')
  }

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      handleFinishRename()
    } else if (e.key === 'Escape') {
      setEditingId(null)
      setEditName('')
    }
  }

  const handleColorChange = async (calendarId: string, color: string): Promise<void> => {
    if (!isWriter() && !(await requestEditing())) return
    const calendar = useCalendarStore.getState().getCalendar(calendarId)
    if (!calendar) return
    updateCalendar(calendarId, { color })
    setColorPickerCalendarId(null)

    if (calendar?.accountId) {
      try {
        await updateCalDAVCalendar(calendarId, { color })
      } catch (error) {
        const reason = serverFailureReason(error)
        showToast(
          reason
            ? t('views.sidebar.colorChangedLocallyButFailedReason', { reason })
            : t('views.sidebar.colorChangedLocallyButFailed')
        )
      }
    }
  }

  useEffect(() => {
    if (!colorPickerCalendarId) return

    const handlePointerDown = (event: PointerEvent): void => {
      if (!colorPickerRef.current?.contains(event.target as Node)) {
        setColorPickerCalendarId(null)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setColorPickerCalendarId(null)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [colorPickerCalendarId])

  const [isResizing, setIsResizing] = useState(false)
  const COLLAPSE_THRESHOLD = 255

  const handleSidebarResizeStart = useCallback(
    (e: React.MouseEvent): void => {
      e.preventDefault()
      setIsResizing(true)
      const startX = e.clientX
      const startWidth = sidebarWidth
      const onMove = (ev: MouseEvent): void => {
        const delta = ev.clientX - startX
        const newWidth = Math.min(500, startWidth + delta)
        if (newWidth < COLLAPSE_THRESHOLD) {
          setIsCollapsed(true)
          document.removeEventListener('mousemove', onMove)
          document.removeEventListener('mouseup', onUp)
          document.body.style.cursor = ''
          document.body.style.userSelect = ''
          setIsResizing(false)
          return
        }
        updateSettings({ sidebarWidth: newWidth })
      }
      const onUp = (): void => {
        document.removeEventListener('mousemove', onMove)
        document.removeEventListener('mouseup', onUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
        setIsResizing(false)
      }
      document.addEventListener('mousemove', onMove)
      document.addEventListener('mouseup', onUp)
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    },
    [sidebarWidth, updateSettings]
  )

  // Auto-collapse if stored width is below threshold
  useEffect(() => {
    if (sidebarWidth < COLLAPSE_THRESHOLD && !isCollapsed) {
      setIsCollapsed(true)
    }
  }, [sidebarWidth, isCollapsed])

  const miniCalendarDays = useMemo(() => {
    const monthStart = startOfMonth(effectiveMiniDate)
    const monthEnd = endOfMonth(effectiveMiniDate)
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: firstDayOfWeek })
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: firstDayOfWeek })
    return eachDayOfInterval({ start: calendarStart, end: calendarEnd })
  }, [effectiveMiniDate, firstDayOfWeek])

  const weekdays = useMemo(() => getNarrowWeekdayLabels(firstDayOfWeek || 0), [firstDayOfWeek])

  const miniWeeks = useMemo(() => {
    const weeks: Date[][] = []
    for (let i = 0; i < miniCalendarDays.length; i += 7) {
      weeks.push(miniCalendarDays.slice(i, i + 7))
    }
    return weeks
  }, [miniCalendarDays])

  const handlePrevMonth = (): void => {
    setMiniDate(subMonths(effectiveMiniDate, 1))
  }

  const handleNextMonth = (): void => {
    setMiniDate(addMonths(effectiveMiniDate, 1))
  }

  const handleDayClick = (day: Date): void => {
    setCurrentDate(format(day, 'yyyy-MM-dd'))
    setMiniDate(day)
  }

  const handleDayDoubleClick = (day: Date): void => {
    setCurrentDate(format(day, 'yyyy-MM-dd'))
    setMiniDate(day)
    navigate('/day')
  }

  const handleToday = (): void => {
    const today = new Date()
    setCurrentDate(format(today, 'yyyy-MM-dd'))
    setMiniDate(today)
  }

  useEffect(() => {
    if (isOpen && onClose) {
      const handleResize = (): void => {
        if (window.innerWidth > 950) {
          onClose()
        }
      }
      window.addEventListener('resize', handleResize)
      return () => window.removeEventListener('resize', handleResize)
    }
  }, [isOpen, onClose])

  useEffect(() => {
    const check = (): void => setIsCompact(window.innerWidth <= 950)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  const sidebarRef = useRef<HTMLDivElement>(null)
  // Owned by framer so the drag and the exit animation write the same value —
  // see useDrawerDrag's scrimOpacity doc for why a plain ref flashes.
  const scrimOpacity = useMotionValue(1)
  useDrawerDrag(sidebarRef, {
    onClose,
    scrimOpacity,
    draggingClass: styles.dragging,
    enabled: isOpen && isCompact,
  })

  const sidebarClass = `${styles.sidebar}${isOpen ? ` ${styles.open}` : ''}${isCollapsed && !isCompact ? ` ${styles.sidebarCollapsed}` : ''}${isResizing ? ` ${styles.resizing}` : ''}`

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            className={styles.overlay}
            style={{ opacity: scrimOpacity }}
            onClick={onClose}
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
          />
        )}
      </AnimatePresence>
      <div
        ref={sidebarRef}
        className={sidebarClass}
        style={{
          width:
            isCollapsed && !isCompact
              ? undefined
              : isCompact
                ? Math.min(340, window.innerWidth * 0.85)
                : sidebarWidth,
          minWidth:
            isCollapsed && !isCompact
              ? undefined
              : isCompact
                ? Math.min(340, window.innerWidth * 0.85)
                : sidebarWidth,
        }}
        data-component="sidebar"
        data-tab-busy={
          !!(
            editingId ||
            showCreateCalendar ||
            showDeleteCalendar ||
            showSubscribeCalendar ||
            settingsCalendar
          )
        }
      >
        {/* Sidebar content — hidden when collapsed via CSS */}
        <div className={styles.sidebarContent}>
          {/* Keyed off isCompact, not isOpen: unmounting on close yanked ~50px
              out of the layout while the panel was still sliding off-screen,
              so the whole sidebar visibly jumped upward mid-exit. Off-screen
              it costs nothing to keep mounted. */}
          {isCompact && (
            <div className={styles.sidebarBrand}>
              <div className={styles.sidebarBrandDiamond} />
              <span className={styles.sidebarBrandName}>Calino</span>
            </div>
          )}
          <div className={styles.miniCalendar}>
            <div className={styles.miniHeader}>
              <button
                onClick={handlePrevMonth}
                className={styles.miniNavBtn}
                aria-label={t('views.sidebar.previousMonth')}
              >
                <ChevronLeft />
              </button>
              <div style={{ position: 'relative' }} ref={dropdownRef}>
                <span
                  className={`${styles.miniMonth} ${
                    yearComesFirst() ? styles.miniMonthYearFirst : ''
                  }`}
                >
                  <button onClick={handleMonthClick} className={styles.miniMonthButton}>
                    {formatDisplayDate(effectiveMiniDate, 'MMMM')}
                  </button>
                  {showMonthDropdown && (
                    <div className={styles.yearDropdown}>
                      {months.map((month, index) => (
                        <button
                          key={month}
                          onClick={() => handleMonthSelect(index)}
                          className={`${styles.yearOption} ${
                            index === effectiveMiniDate.getMonth() ? styles.yearOptionSelected : ''
                          }`}
                        >
                          {month}
                        </button>
                      ))}
                    </div>
                  )}
                  <button onClick={handleYearClick} className={styles.miniMonthButton}>
                    {formatYearHeading(format(effectiveMiniDate, 'yyyy'))}
                  </button>
                  {showYearDropdown && (
                    <div className={`${styles.yearDropdown} ${styles.yearDropdownRight}`}>
                      {years.map((year) => (
                        <button
                          key={year}
                          onClick={() => handleYearSelect(year)}
                          className={`${styles.yearOption} ${
                            year === effectiveMiniDate.getFullYear()
                              ? styles.yearOptionSelected
                              : ''
                          }`}
                        >
                          {year}
                        </button>
                      ))}
                    </div>
                  )}
                </span>
              </div>
              <button
                onClick={handleNextMonth}
                className={styles.miniNavBtn}
                aria-label={t('views.sidebar.nextMonth')}
              >
                <ChevronRight />
              </button>
            </div>
            <div
              className={`${styles.miniWeekdays} ${showWeekNumbersInSidebar ? styles.withWeekNum : ''}`}
            >
              {showWeekNumbersInSidebar && (
                <span className={styles.miniWeekNumHeader} aria-hidden="true" />
              )}
              {weekdays.map((day, idx) => (
                <span key={idx} className={styles.miniWeekday} data-component="mini-weekday">
                  {day}
                </span>
              ))}
            </div>
            <div className={styles.miniDaysWrapper}>
              {miniWeeks.map((week, weekIdx) => (
                <div
                  key={weekIdx}
                  className={`${styles.miniDays} ${showWeekNumbersInSidebar ? styles.withWeekNum : ''}`}
                >
                  {showWeekNumbersInSidebar && (
                    <span className={styles.miniWeekNumber} data-component="mini-week-number">
                      {isoWeekForRow(week[0])}
                    </span>
                  )}
                  {week.map((day) => {
                    const isCurrentMonth = isSameMonth(day, effectiveMiniDate)
                    const isSelected = isSameDay(day, parseISO(currentDate))
                    const isTodayDate = isHomeToday(day)
                    return (
                      <button
                        key={day.toISOString()}
                        className={`${styles.miniDay} ${!isCurrentMonth ? styles.otherMonth : ''} ${
                          isSelected ? styles.selected : ''
                        } ${isTodayDate ? styles.today : ''}`}
                        onClick={() => handleDayClick(day)}
                        onDoubleClick={() => handleDayDoubleClick(day)}
                      >
                        {format(day, 'd')}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
            <button
              className={styles.todayBtn}
              onClick={handleToday}
              data-component="sidebar-today-button"
            >
              {t('common:actions.today')}
            </button>
          </div>

          {!isCompact && !isCollapsed && <TodayAnnouncement />}
          <div className={styles.calendars}>
            <div className={styles.sectionTitleRow}>
              <button
                type="button"
                className={`${styles.sectionHeader} ${styles.calendarSectionToggle}`}
                onClick={() => setIsCalendarsExpanded(!isCalendarsExpanded)}
                aria-expanded={isCalendarsExpanded}
                aria-controls="sidebar-calendars"
                data-component="calendar-section-toggle"
              >
                <span className={styles.sectionTitle}>{t('views.sidebar.calendars')}</span>
                {calendars.length > 0 && (
                  <span className={styles.sectionCount}>
                    {calendars.filter((calendar) => calendar.isVisible).length}/{calendars.length}
                  </span>
                )}
                <ChevronDown
                  className={`${styles.chevron} ${isCalendarsExpanded ? styles.chevronExpanded : ''}`}
                />
              </button>
              <div className={styles.calendarHeaderActions}>
                {isCalendarIsolated && (
                  <button
                    type="button"
                    className={`${styles.addCalendarButton} ${styles.showAllCalendarsButton}`}
                    onClick={restoreCalendarVisibility}
                    title={t('views.sidebar.showAllCalendars')}
                    aria-label={t('views.sidebar.showAllCalendars')}
                    data-component="show-all-calendars"
                  >
                    {t('views.sidebar.showAll')}
                  </button>
                )}
                <button
                  className={`${styles.addCalendarButton} ${isSyncingAll || globalSyncStatus === 'syncing' ? styles.headerSyncing : ''}`}
                  onClick={handleSyncAll}
                  title={t('views.sidebar.syncAllCalendars')}
                  aria-label={t('views.sidebar.syncAllCalendars')}
                  data-component="sync-all-calendars"
                  disabled={accountIds.length === 0 || isSyncingAll}
                >
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M23 4v6h-6M1 20v-6h6" />
                    <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                  </svg>
                </button>
                <button
                  className={styles.addCalendarButton}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    const show = () => setAddCalendarMenu({ x: rect.left, y: rect.bottom + 4 })
                    if (!deferEdit(show)) show()
                  }}
                  title={t('views.sidebar.addCalendar')}
                  aria-label={t('views.sidebar.addCalendar')}
                >
                  <PlusIcon />
                </button>
              </div>
            </div>
            <AnimatePresence initial={false}>
              {isCalendarsExpanded && (
                <motion.div
                  id="sidebar-calendars"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -5 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                  className={styles.calendarList}
                >
                  {calendars.length === 0 && (
                    <EmptyState
                      title={t('views.sidebar.noCalendarsYet')}
                      description={t('views.sidebar.noCalendarsYetDescription')}
                      action={
                        <button
                          className={styles.addCalendarButton}
                          onClick={() => setShowAddCalendar(true)}
                          aria-label={t('views.sidebar.addCaldavAccount')}
                          data-component="sidebar-empty-add"
                        >
                          + {t('views.sidebar.addCaldavAccount')}
                        </button>
                      }
                    />
                  )}
                  <DndContext
                    sensors={calendarSensors}
                    collisionDetection={closestCenter}
                    onDragEnd={({ active, over }) => {
                      if (over) reorderCalendar(String(active.id), String(over.id))
                    }}
                  >
                    <SortableContext
                      items={calendars.map((calendar) => calendar.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      {calendars.map((calendar) => (
                        <SidebarCalendarRow
                          key={calendar.id}
                          calendar={calendar}
                          onContextMenu={(e) => handleContextMenu(e, calendar.id)}
                        >
                          <input
                            type="checkbox"
                            checked={calendar.isVisible}
                            onChange={(e) => {
                              // Alt/Option-click is the shortcut for "Show only this calendar".
                              // A checkbox's change event is driven by its click, so
                              // the native event carries the modifier keys.
                              if (e.nativeEvent instanceof MouseEvent && e.nativeEvent.altKey) {
                                isolateCalendar(calendar.id)
                              } else {
                                toggleCalendarVisibility(calendar.id)
                              }
                            }}
                            className={styles.checkbox}
                            data-component="calendar-visibility-toggle"
                            data-calendar-id={calendar.id}
                            aria-label={t('views.sidebar.showCalendarName', {
                              name: calendar.name,
                            })}
                          />
                          <div
                            className={styles.colorPicker}
                            ref={colorPickerCalendarId === calendar.id ? colorPickerRef : undefined}
                          >
                            <button
                              type="button"
                              className={styles.colorDot}
                              style={{ backgroundColor: calendar.color }}
                              data-component="calendar-color-dot"
                              onClick={(event) => {
                                event.preventDefault()
                                setColorPickerCalendarId((current) =>
                                  current === calendar.id ? null : calendar.id
                                )
                              }}
                              aria-label={t('views.sidebar.changeCalendarColor', {
                                name: calendar.name,
                              })}
                              aria-expanded={colorPickerCalendarId === calendar.id}
                              aria-controls={`calendar-color-picker-${calendar.id}`}
                            />
                            {colorPickerCalendarId === calendar.id && (
                              <div
                                id={`calendar-color-picker-${calendar.id}`}
                                className={styles.colorPickerMenu}
                                role="group"
                                aria-label={t('views.sidebar.colorPickerFor', {
                                  name: calendar.name,
                                })}
                                data-component="calendar-color-picker"
                              >
                                <div className={styles.colorPresets}>
                                  {CALENDAR_COLOR_PRESETS.map((color) => (
                                    <button
                                      key={color}
                                      type="button"
                                      className={`${styles.colorPreset} ${calendar.color.toLowerCase() === color.toLowerCase() ? styles.colorPresetSelected : ''}`}
                                      style={{ backgroundColor: color }}
                                      onClick={(event) => {
                                        event.preventDefault()
                                        handleColorChange(calendar.id, color)
                                      }}
                                      aria-label={t('views.sidebar.useColorFor', {
                                        color,
                                        name: calendar.name,
                                      })}
                                    />
                                  ))}
                                  <span
                                    className={`${styles.customColorPicker} ${
                                      !CALENDAR_COLOR_PRESETS.some(
                                        (preset) =>
                                          preset.toLowerCase() === calendar.color.toLowerCase()
                                      )
                                        ? styles.customColorPickerSelected
                                        : ''
                                    }`}
                                  >
                                    <input
                                      type="color"
                                      value={calendar.color}
                                      onChange={(event) =>
                                        handleColorChange(calendar.id, event.target.value)
                                      }
                                      aria-label={t('views.sidebar.customColorFor', {
                                        name: calendar.name,
                                      })}
                                    />
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                          {editingId === calendar.id ? (
                            <input
                              ref={inputRef}
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              onBlur={handleFinishRename}
                              onKeyDown={handleKeyDown}
                              className={styles.renameInput}
                            />
                          ) : (
                            <span
                              className={styles.calendarName}
                              onDoubleClick={() => handleStartRename(calendar.id, calendar.name)}
                            >
                              {calendar.name}
                            </span>
                          )}
                          {calendar.accountId && (
                            <button
                              className={`${styles.syncButton} ${syncingCalendarId === calendar.id || syncState.status === 'syncing' || globalSyncStatus === 'syncing' ? styles.syncing : ''} ${syncStatus[calendar.id] === 'success' ? styles.success : ''} ${syncStatus[calendar.id] === 'error' ? styles.error : ''}`}
                              onClick={() => handleSyncCalendar(calendar.id, calendar.accountId)}
                              title={t('views.sidebar.syncCalendar')}
                              aria-label={t('views.sidebar.syncCalendarName', {
                                name: calendar.name,
                              })}
                              disabled={!!syncingCalendarId}
                            >
                              {syncStatus[calendar.id] === 'success' ? (
                                <svg
                                  aria-hidden="true"
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M20 6L9 17l-5-5" />
                                </svg>
                              ) : syncStatus[calendar.id] === 'error' ? (
                                <svg
                                  aria-hidden="true"
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M18 6L6 18M6 6l12 12" />
                                </svg>
                              ) : (
                                <svg
                                  aria-hidden="true"
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                >
                                  <path d="M23 4v6h-6M1 20v-6h6" />
                                  <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                                </svg>
                              )}
                            </button>
                          )}
                        </SidebarCalendarRow>
                      ))}
                    </SortableContext>
                  </DndContext>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <MiniTasksSection
            isExpanded={isTasksExpanded}
            onToggle={() => setIsTasksExpanded(!isTasksExpanded)}
          />

          <div className={styles.stickyBottom}>
            {categories.length > 0 && (
              <div className={styles.categoriesWrapper}>
                <button
                  type="button"
                  className={styles.sectionHeader}
                  onClick={() => setIsCategoriesExpanded(!isCategoriesExpanded)}
                  aria-expanded={isCategoriesExpanded}
                  aria-controls="sidebar-categories"
                  data-component="category-section-toggle"
                >
                  <span className={styles.sectionTitle}>{t('views.sidebar.categories')}</span>
                  <ChevronDown
                    className={`${styles.chevron} ${isCategoriesExpanded ? styles.chevronExpanded : ''}`}
                  />
                </button>
                <AnimatePresence>
                  {isCategoriesExpanded && (
                    <motion.div
                      id="sidebar-categories"
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 5 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                      className={styles.categoryCard}
                    >
                      <div className={styles.categoryCardList}>
                        {categories.map((category) => (
                          <button
                            key={category.id}
                            className={`${styles.categoryItem} ${selectedCategoryIds.includes(category.id) ? styles.categoryItemSelected : ''}`}
                            onClick={() => toggleCategoryFilter(category.id)}
                          >
                            <span className={styles.categoryCheck}>
                              <svg
                                className={styles.categoryCheckSvg}
                                viewBox="0 0 12 12"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M2 6l3 3 5-5" />
                              </svg>
                            </span>
                            <span
                              className={styles.categoryDot}
                              style={{ backgroundColor: category.color }}
                            />
                            <span className={styles.categoryName}>{category.name}</span>
                          </button>
                        ))}
                      </div>
                      <div className={styles.categoryToggle}>
                        <span className={styles.categoryToggleLabel}>
                          {t('views.sidebar.useCategoryColors')}
                        </span>
                        <label className={styles.categoryToggleSwitch}>
                          <input
                            type="checkbox"
                            checked={useCategoryColors}
                            onChange={() =>
                              updateSettings({ useCategoryColors: !useCategoryColors })
                            }
                          />
                          <span className={styles.categoryTogglePill} />
                        </label>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            <SyncStatusIndicator />

            <div className={styles.footer}>
              <Link to="/privacy" className={styles.footerLink}>
                {t('ui.privacy', { ns: 'common' })}
              </Link>
              <UpdateIndicator />
            </div>
          </div>

          <AddCalendarModal isOpen={showAddCalendar} onClose={() => setShowAddCalendar(false)} />
          <SubscribeCalendarModal
            isOpen={showSubscribeCalendar}
            onClose={() => setShowSubscribeCalendar(false)}
            addSubscription={addSubscription}
            updateSubscription={updateSubscription}
          />
          {addCalendarMenu &&
            createPortal(
              <ContextMenu
                x={addCalendarMenu.x}
                y={addCalendarMenu.y}
                items={[
                  {
                    label: t('views.sidebar.addCaldavAccountMenu'),
                    onClick: () => setShowAddCalendar(true),
                  },
                  {
                    label: t('views.sidebar.subscribeToCalendar'),
                    onClick: () => setShowSubscribeCalendar(true),
                  },
                ]}
                onClose={() => setAddCalendarMenu(null)}
                menuId="add-calendar"
              />,
              document.body
            )}
          <EditCalendarSettingsModal
            isOpen={!!settingsCalendar}
            calendarId={settingsCalendar?.id ?? ''}
            onClose={() => setSettingsCalendarId(null)}
          />
          <CreateCalendarModal
            isOpen={showCreateCalendar}
            onClose={() => {
              setShowCreateCalendar(false)
              setCreateCalendarAccountId(null)
            }}
            accountId={createCalendarAccountId}
          />
          <DeleteCalendarDialog
            isOpen={showDeleteCalendar}
            calendarId={deleteCalendarId}
            calendarName={deleteCalendarName}
            onClose={() => {
              setShowDeleteCalendar(false)
              setDeleteCalendarId(null)
              setDeleteCalendarName('')
            }}
            onConfirm={async () => {
              if (deleteCalendarId) {
                try {
                  await deleteCalendarFromServer(deleteCalendarId)
                } catch (error) {
                  showToast(
                    error instanceof Error
                      ? shortSyncErrorMessage(
                          classifySyncError(error.message),
                          error.message,
                          i18n.t('errors:toast.sync.deleteSubject')
                        )
                      : t('views.sidebar.failedToDeleteCalendar')
                  )
                }
              }
            }}
          />
          {contextMenu &&
            createPortal(
              <ContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                items={[
                  isCalendarIsolated
                    ? {
                        label: t('views.sidebar.showAllCalendars'),
                        dataComponent: 'calendar-show-all',
                        needsEditing: false,
                        onClick: () => {
                          restoreCalendarVisibility()
                          closeContextMenu()
                        },
                      }
                    : {
                        label: t('views.sidebar.isolateCalendar'),
                        dataComponent: 'calendar-isolate',
                        needsEditing: false,
                        onClick: () => {
                          isolateCalendar(contextMenu.calendarId)
                          closeContextMenu()
                        },
                      },
                  {
                    label: calendars.find((c) => c.id === contextMenu.calendarId)?.showTasksInViews
                      ? t('views.sidebar.hideTasksInViews')
                      : t('views.sidebar.showTasksInViews'),
                    onClick: () => {
                      const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                      if (calendar) {
                        updateCalendar(contextMenu.calendarId, {
                          showTasksInViews: !calendar.showTasksInViews,
                        })
                      }
                      closeContextMenu()
                    },
                  },
                  {
                    label: hideCompletedTasksInMonthView
                      ? t('views.sidebar.showCompletedTasks')
                      : t('views.sidebar.hideCompletedTasks'),
                    onClick: () => {
                      updateSettings({
                        hideCompletedTasksInMonthView: !hideCompletedTasksInMonthView,
                      })
                      closeContextMenu()
                    },
                  },
                  {
                    label: t('views.sidebar.exportCalendar'),
                    dataComponent: 'export-calendar-ics',
                    needsEditing: false,
                    onClick: () => {
                      const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                      if (calendar) {
                        // Read events off the store rather than a render-time
                        // slice: this exports the whole calendar, not just what
                        // the current view happens to have expanded.
                        const count = exportCalendarIcs(
                          calendar,
                          useCalendarStore.getState().events
                        )
                        showToast(
                          t('views.sidebar.exportedEvents', { count, calendarName: calendar.name })
                        )
                      }
                      closeContextMenu()
                    },
                  },
                  // CalDAV calendar options
                  ...(calendars.find((c) => c.id === contextMenu.calendarId)?.accountId
                    ? [
                        {
                          label: t('views.sidebar.rename'),
                          onClick: () => {
                            const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                            if (calendar) {
                              setEditingId(calendar.id)
                              setEditName(calendar.name)
                            }
                            closeContextMenu()
                          },
                        },
                        {
                          label: t('views.sidebar.calendarSettings', { defaultValue: 'Settings' }),
                          onClick: () => {
                            const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                            if (calendar) {
                              // The menu unmounts. Let the dialog restore focus to the calendar.
                              contextMenu.trigger?.focus({ preventScroll: true })
                              setSettingsCalendarId(calendar.id)
                            }
                            closeContextMenu()
                          },
                        },
                        {
                          label: t('views.sidebar.createCalendarHere'),
                          onClick: () => {
                            const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                            if (calendar?.accountId) {
                              setCreateCalendarAccountId(calendar.accountId)
                              setShowCreateCalendar(true)
                            }
                            closeContextMenu()
                          },
                        },
                        {
                          label: t('common:actions.delete'),
                          onClick: () => {
                            const calendar = calendars.find((c) => c.id === contextMenu.calendarId)
                            if (calendar) {
                              setDeleteCalendarId(calendar.id)
                              setDeleteCalendarName(calendar.name)
                              setShowDeleteCalendar(true)
                            }
                            closeContextMenu()
                          },
                        },
                      ]
                    : [
                        {
                          label: t('common:actions.remove'),
                          onClick: () => {
                            deleteCalendar(contextMenu.calendarId)
                            closeContextMenu()
                          },
                        },
                      ]),
                ]}
                onClose={closeContextMenu}
                menuId="calendar-context"
              />,
              document.body
            )}
          {!isCompact && !isCollapsed && (
            <div className={styles.resizer} onMouseDown={handleSidebarResizeStart} />
          )}
        </div>
      </div>
    </>
  )
}

function UpdateIndicator(): JSX.Element {
  const { t } = useTranslation('calendar')
  const prefersReducedMotion = useReducedMotion()
  const { hasUpdate, latestVersion, releaseUrl, dismiss } = useUpdateCheck()
  const [showPopup, setShowPopup] = useState(false)
  const [popupPos, setPopupPos] = useState<{ x: number; bottom: number } | null>(null)
  const triggerRef = useRef<HTMLAnchorElement>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearHideTimeout = (): void => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }

  const updatePosition = (): void => {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      setPopupPos({ x: rect.left, bottom: window.innerHeight - rect.top + 8 })
    }
  }

  const handleMouseEnter = (): void => {
    clearHideTimeout()
    updatePosition()
    setShowPopup(true)
  }

  const handleMouseLeave = (): void => {
    timeoutRef.current = setTimeout(() => setShowPopup(false), 150)
  }

  if (!hasUpdate || !latestVersion) {
    return (
      <a
        href={`https://github.com/${config.githubRepo}`}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.footerLink}
      >
        GitHub
      </a>
    )
  }

  return (
    <>
      <a
        ref={triggerRef}
        href={releaseUrl ?? `https://github.com/${config.githubRepo}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`${styles.footerLink} ${styles.updateLink}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <span className={styles.updateDot} />
        <span className={styles.updateShimmer}>GitHub</span>
      </a>
      {createPortal(
        <AnimatePresence>
          {showPopup && (
            <motion.div
              className={styles.updatePopup}
              style={{
                position: 'fixed',
                left: popupPos?.x ?? 0,
                bottom: popupPos?.bottom ?? 0,
                width: 220,
              }}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
            >
              <p className={styles.updatePopupText}>
                {t('views.sidebar.updateAvailable', { version: latestVersion })}
              </p>
              <p className={styles.updatePopupCurrent}>
                {t('views.sidebar.updateCurrentVersion', { version: config.appVersion })}
              </p>
              <div className={styles.updatePopupActions}>
                <button className={styles.updateDismissBtn} onClick={dismiss}>
                  {t('views.sidebar.updateDismiss')}
                </button>
                <a
                  href={releaseUrl ?? `https://github.com/${config.githubRepo}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.updateViewBtn}
                >
                  {t('views.sidebar.updateViewRelease')}
                </a>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  )
}

function ChevronDown({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className={className}
    >
      <path
        d="M4 6L8 10L12 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function PlusIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none">
      <path
        d="M7 3V11M3 7H11"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
