import { useTaskRows } from '../hooks/useTaskRows'
import { completionFeedback } from '../lib/taskFeedback'
import { Modal } from '@/components/common/Modal'
import { finishDiscovery } from '@/features/releases/discovery'
import { useState, useEffect, useMemo, useRef, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, CalendarPlus, ChevronRight, ListChecks, Plus } from 'lucide-react'
import { addDays, formatDayMonth } from '@/lib/datetime'
import { formatTravelDuration } from '@/lib/events'
import {
  formatHome,
  formatHomeClock,
  homeDayKey,
  homeMidnight,
  homeMinutes,
  storedDayKey,
} from '@/lib/homeTimezone'
import { resolveRecurringTasks } from '@/lib/openTasks'
import { completeTaskAndSync } from '@/lib/taskCompletion'
import { getJournalEntriesForDate, useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import type { CalendarEvent } from '@/types'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { useNow } from '../hooks/useNow'
import { useAppointments } from '../hooks/useAppointments'
import {
  busyIntervals,
  dayWindow,
  MINUTE,
  openings,
  suggest,
  type Appointment,
  type Interval,
} from '../lib/availability'
import { TodayCard } from './TodayCard'
import {
  OpenTodayOptions,
  useSectionLabel,
  setSectionVisible,
  parts,
  type Card,
  type TodaySection,
} from '../hooks/useTodaySections'
import { occasion } from '../lib/todayArtwork'
import { TodayBanner } from './TodayBanner'
import { TodaySkySettings } from './TodaySkySettings'
import { TodayTimeline, EventRow, JumpToNow } from './TodayTimeline'
import styles from './TodayView.module.css'

function Customize({ day, close }: { day: string; close: () => void }): JSX.Element {
  const { t } = useTranslation(['calendar', 'settings'])
  const label = useSectionLabel()
  const southern = useSettingsStore((s) => s.todaySouthernSeasons)
  const hidden = useSettingsStore((s) => s.todayHiddenSections)
  const journal = useSettingsStore((s) => s.journalEnabled)
  const startup = useSettingsStore((s) => s.todayStartup)
  const update = useSettingsStore((s) => s.updateSettings)
  const setOverlayOpen = useCalendarStore((s) => s.setOverlayOpen)
  useEffect(() => {
    setOverlayOpen(true)
    return () => setOverlayOpen(false)
  }, [setOverlayOpen])
  function toggle(key: TodaySection) {
    return (
      <label key={key}>
        <input
          type="checkbox"
          checked={!hidden.includes(key) && (key !== 'journal' || journal)}
          onChange={(e) => setSectionVisible(key, e.target.checked)}
        />
        {label(key)}
      </label>
    )
  }
  return (
    <Modal
      isOpen
      title={t('today.customize')}
      onClose={close}
      className={styles.customize}
      contentClassName={styles.options}
    >
      <div data-component="today-options">
        {(Object.keys(parts) as Card[]).map((card) => (
          <div key={card} className={styles.optionGroup}>
            {toggle(card)}
            {!hidden.includes(card) && parts[card].length > 0 && (
              <div className={styles.subOptions}>
                {parts[card].map(toggle)}
                {card === 'banner' && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={southern}
                        onChange={(e) => update({ todaySouthernSeasons: e.target.checked })}
                      />
                      {t('today.southern')}
                    </label>
                    <TodaySkySettings day={day} />
                  </>
                )}
              </div>
            )}
          </div>
        ))}
        <div className={styles.optionGroup}>
          <label>
            <input
              type="checkbox"
              checked={startup}
              onChange={() => update({ todayStartup: !startup })}
            />
            {t('settings:calendar.todayStartup.label')}
          </label>
          <button onClick={() => update({ todayEnabled: false, todayStartup: false })}>
            {t('today.disable')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function openSlot(slot: Interval, title?: string) {
  const wall = (ms: number) => formatHome(new Date(ms), "yyyy-MM-dd'T'HH:mm")
  useCalendarStore.getState().openModal(wall(slot.start), wall(slot.end), undefined, 'event', title)
}

function inDay(items: Appointment[], key: string) {
  const start = +homeMidnight(key),
    end = +homeMidnight(addDays(key, 1))
  return items.filter((i) => i.start < end && (i.end > start || i.start >= start))
}

export function TodayView(): JSX.Element {
  useEffect(() => finishDiscovery('today', 'explored'), [])
  const { t } = useTranslation('calendar')
  const now = useNow()
  const day = homeDayKey(now)
  const tomorrow = addDays(day, 1)
  const hidden = useSettingsStore((s) => s.todayHiddenSections)
  const journal = useSettingsStore((s) => s.journalEnabled) && !hidden.includes('journal')
  const schedule = !hidden.includes('schedule')
  const showTomorrow = !hidden.includes('tomorrow')
  const tasks =
    !hidden.includes('tasks') && ['due', 'overdue', 'upcoming'].some((key) => !hidden.includes(key))
  const hours = useSettingsStore((s) => s.schedulingHours)
  const timeFormat = useSettingsStore((s) => s.timeFormat)
  const duration = useSettingsStore((s) => s.defaultDuration)
  const open = useCalendarStore((s) => s.openModal)
  const items = useAppointments(day, addDays(day, 7))
  const busy = useMemo(() => busyIntervals(items), [items])
  const today = inDay(items, day)
  const tomorrowItems = inDay(items, tomorrow).filter(
    (i) => !i.event.isAllDay || !hidden.includes('allDay')
  )
  const allDay = hidden.includes('allDay') ? [] : today.filter((i) => i.event.isAllDay)
  const motif = occasion(
    day,
    hidden.includes('eventArt') || hidden.includes('banner')
      ? []
      : [...allDay, ...today.filter((i) => !i.event.isAllDay)].map((i) => i.event)
  )
  const scroll = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  const showOptions = () => setCustomizing(true)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 740))
    observer.observe(scroll.current!)
    return () => observer.disconnect()
  }, [])
  const timed = today.filter((i) => !i.event.isAllDay)
  const active = timed.filter((i) => i.start <= +now && +now < i.end)
  const next = timed.find((i) => i.start > +now)
  const midnight = +homeMidnight(tomorrow)
  const overnight = items.filter(
    (i) => i.start >= midnight && i.depart < midnight && i.depart >= +homeMidnight(day)
  )
  const departing = [...timed, ...overnight]
    .filter((i) => i.start > +now && i.depart < i.start && i.depart <= +now + 30 * MINUTE)
    .sort((a, b) => a.depart - b.depart)[0]
  const focus =
    departing ?? active[0] ?? next ?? overnight[0] ?? (!timed.length ? allDay[0] : undefined)
  const finished =
    !departing &&
    !overnight.length &&
    !next &&
    !active.length &&
    (timed.length > 0 ||
      (homeMinutes(now) >= 17 * 60 && tomorrowItems.length > 0 && !allDay.length))
  const tomorrowTimed = tomorrowItems.filter((i) => !i.event.isAllDay && i.start >= midnight)
  const departure = tomorrowTimed
    .filter((i) => i.depart < i.start)
    .sort((a, b) => a.depart - b.depart)[0]
  const groups = useTodayTasks(day, tasks)
  const tomorrowTasks = hidden.includes('upcoming')
    ? []
    : groups.filter((i) => i.key === tomorrow).map((i) => i.task)
  const evening = finished || homeMinutes(now) >= 17 * 60
  const noCards = hidden.includes('banner') && !tasks && !schedule && !journal && !showTomorrow
  const update = useSettingsStore((s) => s.updateSettings)
  const window = dayWindow(day, hours)
  const gaps = hidden.includes('gaps')
    ? []
    : openings(busy, {
        ...window,
        start: Math.max(window.start, Math.ceil(+now / (5 * MINUTE)) * 5 * MINUTE),
      }).filter((i) => i.end - i.start >= 15 * MINUTE)
  const setCurrentDate = useCalendarStore((s) => s.setCurrentDate)
  useEffect(() => {
    setCurrentDate(day)
  }, [day, setCurrentDate])

  const preview = showTomorrow && (
    <TodayCard card="tomorrow">
      <h2>
        {t('surface.tomorrow')}
        <small>{formatDayMonth(tomorrow)}</small>
      </h2>
      {evening && (tomorrowItems.length > 0 || tomorrowTasks.length > 0) && (
        <div className={styles.brief}>
          <strong>
            {t('today.total', { count: tomorrowItems.length })}
            {tomorrowTasks.length > 0 &&
              ` · ${t('today.dueCount', { count: tomorrowTasks.length })}`}
          </strong>
          {departure && (
            <span>
              {departure.depart < midnight && `${t('surface.today')} · `}
              {t('today.depart', {
                time: formatHomeClock(new Date(departure.depart), timeFormat),
              })}{' '}
              · {departure.event.title}
            </span>
          )}
        </div>
      )}
      {tomorrowItems.map((item) => (
        <EventRow key={item.event.id} day={tomorrow} item={item} now={+now} compact />
      ))}
      {evening &&
        tomorrowTasks.slice(0, 3).map((task) => (
          <button
            key={task.id}
            className={styles.dueTomorrow}
            onClick={() => open(undefined, undefined, task.id, 'task')}
          >
            <ListChecks size={16} />
            {task.title}
          </button>
        ))}
      {!tomorrowItems.length && (
        <button className={styles.link} onClick={() => open(tomorrow)}>
          + {t('surface.newEvent')}
        </button>
      )}
    </TodayCard>
  )
  return (
    <OpenTodayOptions value={showOptions}>
      <div ref={scroll} className={styles.scroll} data-component="today-view">
        <div className={styles.page}>
          {noCards && (
            <div className={styles.empty}>
              <h2>{t('today.hiddenAll')}</h2>
              <button aria-haspopup="dialog" onClick={showOptions}>
                {t('today.customize')}
              </button>
              <button onClick={() => update({ todayHiddenSections: [] })}>
                {t('today.restore')}
              </button>
            </div>
          )}
          {!hidden.includes('banner') && (
            <TodayBanner
              key={day}
              day={day}
              now={now}
              motif={motif}
              active={active.length}
              focus={focus}
              firstTomorrow={showTomorrow ? tomorrowTimed[0] : undefined}
              finished={finished}
              empty={!timed.length && !allDay.length}
            />
          )}
          <div
            className={`${styles.columns} ${(!tasks && !journal) || (!schedule && !showTomorrow) ? styles.single : ''}`}
          >
            {(schedule || (showTomorrow && !narrow)) && (
              <div className={styles.stack}>
                {schedule && (
                  <TodayCard card="schedule">
                    <h2>
                      {t('today.schedule')}
                      <button
                        className={styles.icon}
                        aria-label={t('surface.newEvent')}
                        onClick={() => open(day)}
                      >
                        <Plus size={18} />
                      </button>
                    </h2>
                    <TodayTimeline
                      key={day}
                      day={day}
                      now={+now}
                      timed={timed}
                      overnight={overnight}
                      allDay={allDay}
                      gaps={gaps}
                      next={active.length ? undefined : next}
                      openGap={(gap) =>
                        openSlot({
                          start: gap.start,
                          end: Math.min(gap.end, gap.start + duration * MINUTE),
                        })
                      }
                    />
                    {!timed.length && !gaps.length && (
                      <button className={styles.link} onClick={() => open(day)}>
                        + {t('surface.newEvent')}
                      </button>
                    )}
                  </TodayCard>
                )}
                {!narrow && preview}
              </div>
            )}
            {(tasks || journal) && (
              <div className={styles.stack}>
                {tasks && <TodayTasks groups={groups} key={day} day={day} now={+now} busy={busy} />}
                {journal && <TodayJournal day={day} />}
              </div>
            )}
            {narrow && preview}
          </div>
        </div>
        {schedule && <JumpToNow key={day} scroll={scroll} />}
      </div>
      {customizing && <Customize day={day} close={() => setCustomizing(false)} />}
    </OpenTodayOptions>
  )
}

function TodayJournal({ day }: { day: string }): JSX.Element {
  const { t } = useTranslation('calendar')
  const events = useCalendarStore((s) => s.events)
  const calendars = useCalendarStore((s) => s.calendars)
  const open = useCalendarStore((s) => s.openJournalModal)
  const entries = useMemo(
    () =>
      getJournalEntriesForDate(
        events,
        day,
        new Set(calendars.filter((c) => c.isVisible).map((c) => c.id))
      ),
    [events, day, calendars]
  )
  return (
    <TodayCard card="journal">
      <h2>
        <BookOpen size={17} />
        {t('views.header.journalTab')}
      </h2>
      {entries.length > 0 && (
        <button className={styles.entries} onClick={() => open(day)}>
          {entries.map((e) => (
            <span key={e.id}>{e.title || e.description}</span>
          ))}
        </button>
      )}
      <button className={styles.write} onClick={() => open(day, true)}>
        {t('today.write')}
      </button>
    </TodayCard>
  )
}

const overduePreview = 3

function useTodayTasks(day: string, enabled: boolean) {
  const { rows: events, holds } = useTaskRows()
  const calendars = useCalendarStore((s) => s.calendars)
  return useMemo(() => {
    if (!enabled) return []
    const visible = new Map(calendars.filter((c) => c.isVisible).map((c) => [c.id, c]))
    const limit = addDays(day, 7)
    const result: {
      task: CalendarEvent
      key: string
      readOnly: boolean
      finishing: boolean
      group: 'due' | 'overdue' | 'upcoming'
    }[] = []
    for (const task of resolveRecurringTasks(events)) {
      if (task.type !== 'task' || !task.dueDate || !visible.has(task.calendarId)) continue
      const key = storedDayKey(task.dueDate, task.timezone, task.isAllDay)
      if (key > limit || (task.completed && key !== day)) continue
      result.push({
        task,
        key,
        finishing: holds.has(task.occurrenceMasterId ?? task.id),
        readOnly: !!visible.get(task.calendarId)?.readOnly,
        group: key === day ? 'due' : key < day ? 'overdue' : 'upcoming',
      })
    }
    return result.sort(
      (a, b) =>
        a.key.localeCompare(b.key) || Number(!!a.task.completed) - Number(!!b.task.completed)
    )
  }, [calendars, events, day, enabled, holds])
}

function TodayTasks({
  groups,
  day,
  now,
  busy,
}: {
  day: string
  now: number
  groups: ReturnType<typeof useTodayTasks>
  busy: Interval[]
}): JSX.Element {
  const { t } = useTranslation('calendar')
  const hidden = useSettingsStore((s) => s.todayHiddenSections)
  const duration = useSettingsStore((s) => s.defaultDuration)
  const hours = useSettingsStore((s) => s.schedulingHours)
  const timeFormat = useSettingsStore((s) => s.timeFormat)
  const open = useCalendarStore((s) => s.openModal)
  const { updateEvent, saveRecurrenceOverride, saveRollingTaskCompletion } = useCalDAV()
  const [expandedOverdue, setExpandedOverdue] = useState(false)
  const [planning, setPlanning] = useState<string | null>(null)
  async function toggle(task: CalendarEvent, control: Element) {
    const { completeTask, completeTaskOccurrence, completeTaskOccurrenceRolling, getCalendar } =
      useCalendarStore.getState()
    try {
      await completeTaskAndSync(task, !task.completed, {
        onCompleted: completionFeedback(control),
        completeTask,
        completeTaskOccurrence,
        completeTaskOccurrenceRolling,
        getCalendar,
        updateCalDAVEvent: updateEvent,
        saveRecurrenceOverride,
        saveRollingTaskCompletion,
      })
    } catch {
      /* useCalDAV reports sync failures */
    }
  }
  function choices(task: CalendarEvent) {
    const start = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE
    const slots: Interval[] = []
    for (let i = 0; i < 8 && slots.length < 3; i++) {
      const window = dayWindow(addDays(day, i), hours)
      window.start = Math.max(start, window.start)
      slots.push(...suggest(openings(busy, window), { start, end: start + duration * MINUTE }))
    }
    return (
      <div className={styles.choices}>
        <small>{t('today.block', { duration: formatTravelDuration(duration) })}</small>
        {slots.slice(0, 3).map((slot) => {
          const date = new Date(slot.start)
          const key = homeDayKey(date)
          return (
            <button
              key={slot.start}
              onClick={() => {
                setPlanning(null)
                openSlot(slot, task.title)
              }}
            >
              {key === day ? t('surface.today') : formatDayMonth(key)} ·{' '}
              {formatHomeClock(date, timeFormat)}
            </button>
          )
        })}
        {!slots.length && (
          <button onClick={() => open(day, undefined, undefined, 'event', task.title)}>
            {t('surface.newEvent')}
          </button>
        )}
      </div>
    )
  }
  return (
    <TodayCard card="tasks">
      <h2>
        <ListChecks size={18} />
        {t('views.header.tasksTab')}
        <button
          className={styles.icon}
          aria-label={t('surface.addTask')}
          onClick={() => open(day, undefined, undefined, 'task')}
        >
          <Plus size={18} />
        </button>
      </h2>
      {(['due', 'overdue', 'upcoming'] as const).map((group) => {
        const rows = groups.filter((i) => i.group === group)
        if (hidden.includes(group) || (!rows.length && group !== 'due')) return null
        const overflow = group === 'overdue' && rows.length > overduePreview
        const visibleRows = overflow && !expandedOverdue ? rows.slice(0, overduePreview) : rows
        return (
          <div key={group} data-group={group}>
            <h3>
              {t(`today.${group}`)}{' '}
              {group === 'due' && rows.length > 0 && (
                <small>
                  {rows.filter((i) => i.task.completed).length} / {rows.length}
                </small>
              )}
            </h3>
            {!rows.length && <p>{t('today.noTasks')}</p>}
            {group === 'due' && rows.length > 0 && rows.every((i) => i.task.completed) && (
              <p role="status">{t('today.completed')}</p>
            )}
            {visibleRows.map(({ task, key, readOnly, finishing }) => (
              <div key={task.id}>
                <div className={styles.task}>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      aria-label={task.title}
                      checked={finishing || !!task.completed}
                      disabled={readOnly || finishing}
                      onChange={(e) => void toggle(task, e.currentTarget)}
                    />
                  </label>
                  <button onClick={() => open(undefined, undefined, task.id, 'task')}>
                    {task.title}
                    {key !== day && <small>{formatDayMonth(key)}</small>}
                  </button>
                  {!task.completed && !finishing && (
                    <button
                      className={styles.icon}
                      aria-label={t('today.plan', { title: task.title })}
                      aria-expanded={planning === task.id}
                      onClick={() => setPlanning(planning === task.id ? null : task.id)}
                    >
                      <CalendarPlus size={16} />
                    </button>
                  )}
                </div>
                {planning === task.id && !task.completed && choices(task)}
              </div>
            ))}
            {overflow && (
              <button
                className={styles.overdueToggle}
                aria-expanded={expandedOverdue}
                onClick={() => {
                  if (
                    expandedOverdue &&
                    rows.slice(overduePreview).some(({ task }) => task.id === planning)
                  ) {
                    setPlanning(null)
                  }
                  setExpandedOverdue(!expandedOverdue)
                }}
              >
                <ChevronRight size={14} />
                {expandedOverdue
                  ? t('views.week.less')
                  : t('views.week.moreCount', { count: rows.length - overduePreview })}
              </button>
            )}
          </div>
        )
      })}
    </TodayCard>
  )
}
