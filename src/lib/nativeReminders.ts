import { LocalNotifications } from '@capacitor/local-notifications'
import { addMinutes, parseISO } from 'date-fns'
import { toEventInstant } from '@/lib/datetime'
import { formatHomeClock } from '@/lib/homeTimezone'
import type { CalendarEvent } from '@/types'
import { getEffectiveReminders, reminderBody } from './notifications'
import { openEventDeepLink } from './deepLink'
import { useSettingsStore } from '@/store/settingsStore'
import i18n from './i18n'

const REMINDER_ACTION_TYPE = 'REMINDER_ACTIONS'
const SNOOZE_ACTION_ID = 'snooze-5'
// Event and snooze hashes are nonnegative. Reserve a separate slot for Settings Test.
const TEST_REMINDER_ID = -383

/** Deterministic string → positive 32-bit int, since the plugin requires a
 * numeric notification id. Recomputing the same id from (eventId, reminderId)
 * lets us diff against currently-pending notifications without keeping our
 * own id-mapping storage. */
export function hashToInt32(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) - hash + input.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash)
}

export async function requestNativeReminderPermission(): Promise<boolean> {
  const result = await LocalNotifications.requestPermissions()
  return result.display === 'granted'
}

export async function checkNativeReminderPermission(): Promise<boolean> {
  const result = await LocalNotifications.checkPermissions()
  return result.display === 'granted'
}

// One queue across hook lifetimes. Bridge writes cannot be interrupted, so a
// disable must read pending alarms only after earlier writes have settled.
let reminderQueue = Promise.resolve()

function enqueueReminderWork(work: () => Promise<void>): Promise<void> {
  const result = reminderQueue.then(work)
  reminderQueue = result.catch(() => {})
  return result
}

export function scheduleTestReminder(): Promise<void> {
  return enqueueReminderWork(scheduleTest)
}

async function scheduleTest(): Promise<void> {
  const timeStr = formatHomeClock(new Date(), useSettingsStore.getState().timeFormat)
  await LocalNotifications.schedule({
    notifications: [
      {
        id: TEST_REMINDER_ID,
        title: i18n.t('errors:reminder.testNotificationTitle'),
        body: i18n.t('errors:reminder.testNotificationBody', { time: timeStr }),
        schedule: { at: addMinutes(new Date(), 0.1) },
      },
    ],
  })
}

export async function registerReminderActions(): Promise<void> {
  await LocalNotifications.registerActionTypes({
    types: [
      {
        id: REMINDER_ACTION_TYPE,
        actions: [{ id: SNOOZE_ACTION_ID, title: i18n.t('errors:reminder.snooze5m') }],
      },
    ],
  })
}

/**
 * The true instant a reminder should fire for an event. TZID events store
 * naive wall clocks in the event zone, so they must be resolved through
 * toEventInstant (a trailing-Z start is already a genuine instant and passes
 * through unchanged). All-day events keep their calendar-date behavior — no
 * conversion, because toEventInstant would shift a date-only value a day
 * west of UTC.
 */
export function reminderInstant(event: CalendarEvent, minutesBefore: number): Date {
  const start = event.isAllDay ? parseISO(event.start) : toEventInstant(event.start, event.timezone)
  return new Date(start.getTime() - minutesBefore * 60_000)
}

/**
 * Home-zone display of the event's start time, resolved through
 * toEventInstant for TZID events. Returns 'All day' for all-day events.
 */
export function reminderBodyTime(event: CalendarEvent): string {
  if (event.isAllDay) return i18n.t('errors:reminder.allDay')
  return formatHomeClock(
    toEventInstant(event.start, event.timezone),
    useSettingsStore.getState().timeFormat
  )
}

export function reconcileNativeReminders(
  events: CalendarEvent[],
  signal: AbortSignal
): Promise<void> {
  return enqueueReminderWork(async () => {
    await cancelPending(false, signal)
    if (!signal.aborted) await scheduleEvents(events, signal)
  })
}

async function scheduleEvents(events: CalendarEvent[], signal: AbortSignal): Promise<void> {
  const now = Date.now()
  const toSchedule: Parameters<typeof LocalNotifications.schedule>[0]['notifications'] = []

  for (const event of events) {
    for (const reminder of getEffectiveReminders(event)) {
      const at = reminderInstant(event, reminder.minutesBefore)
      if (at.getTime() <= now) continue

      toSchedule.push({
        id: hashToInt32(`${event.id}:${reminder.id}`),
        title: event.title,
        body: reminderBody(event, at),
        schedule: { at },
        actionTypeId: REMINDER_ACTION_TYPE,
        extra: { eventId: event.id, eventDate: event.start },
      })
    }
  }

  if (toSchedule.length > 0) {
    await LocalNotifications.schedule({ notifications: toSchedule })
    // Locking can unmount the owner with no successor to reconcile. Withdraw
    // only this late batch while we still hold the queue.
    if (signal.aborted) {
      await LocalNotifications.cancel({ notifications: toSchedule.map(({ id }) => ({ id })) })
    }
  }
}

// Reconciliation and mirror takeover replace event, task and snooze alarms.
// Only disabling reminders should also withdraw a pending Settings Test.
export function cancelAllNativeReminders({
  includeTest = false,
  signal,
}: { includeTest?: boolean; signal?: AbortSignal } = {}): Promise<void> {
  return enqueueReminderWork(() => cancelPending(includeTest, signal))
}

async function cancelPending(includeTest: boolean, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  // A stale read can be abandoned immediately. Never race cancel or schedule
  // against abort: a late write could overwrite the next owner's alarms.
  let onAbort!: () => void
  const aborted = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined)
    signal?.addEventListener('abort', onAbort)
  })
  const pending = await Promise.race([LocalNotifications.getPending(), aborted]).finally(() =>
    signal?.removeEventListener('abort', onAbort)
  )
  if (!pending || signal?.aborted) return
  const notifications = pending.notifications
    .filter(({ id }) => includeTest || id !== TEST_REMINDER_ID)
    .map(({ id }) => ({ id }))
  if (notifications.length) await LocalNotifications.cancel({ notifications })
}

const OVERDUE_BADGE_NOTIFICATION_ID = hashToInt32('overdue-tasks-badge')
const OVERDUE_BADGE_CHANNEL_ID = 'overdue-tasks'

/**
 * Android has no API for an app-icon badge: the launcher shows a dot (or a
 * count, on launchers that have one) for as long as the app has a notification
 * up. So the "overdue task badge" is a quiet, standing notification — its own
 * low-importance channel keeps it silent, and a fixed id means posting again
 * updates it in place rather than stacking.
 *
 * `count <= 0` takes it down. It is not tied to a particular task, so tapping
 * it simply opens Calino.
 */
export async function setNativeOverdueBadge(count: number): Promise<void> {
  if (count <= 0) {
    await clearNativeOverdueBadge()
    return
  }
  await LocalNotifications.createChannel({
    id: OVERDUE_BADGE_CHANNEL_ID,
    name: i18n.t('errors:reminder.overdueChannelName'),
    importance: 2,
  })
  await LocalNotifications.schedule({
    notifications: [
      {
        id: OVERDUE_BADGE_NOTIFICATION_ID,
        title: i18n.t('errors:reminder.overdueTasks', { count }),
        body: i18n.t('errors:reminder.overdueTasksBody'),
        channelId: OVERDUE_BADGE_CHANNEL_ID,
        badge: count,
        // Tapping opens the app; the notification should keep reflecting the
        // count rather than vanish, so only a swipe removes it.
        autoCancel: false,
      },
    ],
  })
}

export async function clearNativeOverdueBadge(): Promise<void> {
  await LocalNotifications.removeDeliveredNotifications({
    // The plugin's type demands title/body, but only the id is used to cancel.
    notifications: [{ id: OVERDUE_BADGE_NOTIFICATION_ID, title: '', body: '' }],
  })
}

export function listenForReminderActions(signal: AbortSignal): () => void {
  const listenerPromise = LocalNotifications.addListener(
    'localNotificationActionPerformed',
    (action) => {
      const extra = action.notification.extra as { eventId: string; eventDate: string } | undefined
      if (!extra) return

      if (action.actionId !== SNOOZE_ACTION_ID) {
        // Plain tap (actionId 'tap') — open the event the reminder was about.
        openEventDeepLink(extra.eventId, extra.eventDate)
        return
      }

      void enqueueReminderWork(async () => {
        if (signal.aborted) return
        await LocalNotifications.schedule({
          notifications: [
            {
              id: hashToInt32(`snooze:${extra.eventId}:${Date.now()}`),
              title: action.notification.title ?? i18n.t('calendar:ui.reminderTitle'),
              body: action.notification.body ?? '',
              schedule: { at: addMinutes(new Date(), 5) },
              actionTypeId: REMINDER_ACTION_TYPE,
              extra,
            },
          ],
        })
      })
    }
  )

  return () => {
    void listenerPromise.then((handle) => handle.remove())
  }
}
