import { useEffect, useMemo, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { isDesktop } from '@/features/desktop/tauri'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { withBase } from '@/lib/basePath'
import {
  NOTIFICATION_PERMISSION_CHANGE,
  getNotificationPermission,
  showNotification,
  createNotificationId,
  getDueSnoozedReminders,
  snoozeReminder,
  getEffectiveReminders,
  reminderBody,
} from '@/lib/notifications'
import {
  registerReminderActions,
  reconcileNativeReminders,
  listenForReminderActions,
  checkNativeReminderPermission,
  cancelAllNativeReminders,
} from '@/lib/nativeReminders'
import { useCalendarMirrorStore, mirrorOwnsReminders } from '@/store/calendarMirrorStore'
import {
  purgeLegacyShownReminders,
  readShownReminders,
  recordShownReminders,
} from '@/lib/shownReminders'
import { toEventInstant } from '@/lib/datetime'
import { buildTaskDueReminderEvents } from '@/lib/taskReminders'
import { parseISO, isWithinInterval, addMinutes, addHours, addDays, isAfter } from 'date-fns'
import { toast } from 'sonner'
import i18n from '@/lib/i18n'
import type { CalendarEvent } from '@/types'

const CHECK_INTERVAL_MS = 60 * 1000
// How far ahead to expand recurring series when scheduling reminders. Reminders
// used to be read straight off the stored event, which for a recurring series is
// the master DTSTART — so a weekly standup got exactly one reminder ever, and
// none at all once that first occurrence was in the past.
const REMINDER_HORIZON_DAYS = 30
// Coalesce reconciliation while a sync is streaming events in. Each
// reconcile cancels and reschedules every pending OS notification, so running
// it once per stored event turns a sync into hundreds of bridge round-trips.
const RECONCILE_DEBOUNCE_MS = 1500
// R5.1 — when the page is closed (laptop sleep, app backgrounded, etc.)
// and then reopened, also fire reminders whose trigger time was in the
// last 12 hours but never recorded as shown. The 12h window matches the
// most common "I missed an all-day event" complaint without spamming on
// long-idle browsers.
const CATCH_UP_WINDOW_HOURS = 12

/**
 * The events reminders should actually be scheduled against: recurring series
 * expanded into individual occurrences across the reminder horizon.
 *
 * Each occurrence carries the synthetic `${masterId}-${occurrenceKey}` id from
 * the store's expansion, so occurrences get distinct notification ids and don't
 * collapse onto one another.
 */
function useReminderOccurrences(events: CalendarEvent[]): CalendarEvent[] {
  return useMemo(() => {
    const now = new Date()
    // Reach back over the catch-up window so a missed occurrence can still fire.
    const from = addHours(now, -CATCH_UP_WINDOW_HOURS).toISOString()
    const to = addDays(now, REMINDER_HORIZON_DAYS).toISOString()
    return useCalendarStore.getState().getEventsForDateRange(from, to)
    // `events` is the invalidation signal for the store's expansion cache.
  }, [events])
}

/**
 * One due-date reminder per open task, when the "Task Due Date Reminders"
 * setting is on. Over the same window as the event reminders above, so a task
 * overdue by less than the catch-up window still fires after a reopen.
 */
function useTaskDueReminders(events: CalendarEvent[]): CalendarEvent[] {
  const calendars = useCalendarStore((state) => state.calendars)
  const enabled = useSettingsStore((state) => state.taskDueDateReminders)
  return useMemo(() => {
    if (!enabled) return []
    const now = new Date()
    return buildTaskDueReminderEvents(
      events,
      calendars ?? [],
      addHours(now, -CATCH_UP_WINDOW_HOURS),
      addDays(now, REMINDER_HORIZON_DAYS)
    )
  }, [events, calendars, enabled])
}

export function useNotifications(): void {
  const events = useCalendarStore((state) => state.events)
  const eventReminders = useReminderOccurrences(events)
  const taskDueReminders = useTaskDueReminders(events)
  const reminderEvents = useMemo(
    () => (taskDueReminders.length > 0 ? [...eventReminders, ...taskDueReminders] : eventReminders),
    [eventReminders, taskDueReminders]
  )
  const enableNotifications = useSettingsStore((state) => state.enableDesktopNotifications)
  // When the Android calendar mirror is active the OS alarms our events off
  // CalendarContract, which works with the app closed — strictly better than
  // what we can schedule ourselves. Standing down avoids double notifications.
  const mirrorStatus = useCalendarMirrorStore((state) => state.status)
  const providerOwnsReminders = mirrorOwnsReminders(mirrorStatus)
  // Track reminder ID → scheduled trigger timestamp so we can re-fire
  // when the event is edited (trigger time changes).
  const shownReminders = useRef<Map<string, number>>(new Map())
  // Shown-reminder records written before the key change (see
  // `purgeLegacyShownReminders`) can't be matched to today's keys. When the
  // first check finds some, it remembers that moment here, and catch-up only
  // records, without announcing, triggers from before it. Otherwise every
  // alarm already shown in the last 12 hours would be announced again after upgrading.
  const legacyChecked = useRef(false)
  const legacyCatchUpFloor = useRef(0)
  const hadPermission = useRef(false)

  // Native: real OS-scheduled notifications (fire even with the app closed),
  // replacing the setInterval-based polling below, which only runs while the
  // app is open and foregrounded (see the visibilitychange handling further
  // down) — that's fine on web but useless for a backgrounded mobile app.
  // Keep this separate from event mutations. A sync while disabled must not
  // keep clearing the OS queue. Also clear stale alarms on a disabled launch.
  useEffect(() => {
    if (Capacitor.isNativePlatform() && !enableNotifications) void cancelAllNativeReminders()
  }, [enableNotifications])

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !enableNotifications) return

    let cancelled = false
    let debounceId: ReturnType<typeof setTimeout> | undefined
    // The app setting being on doesn't mean the OS permission is actually
    // granted — a fresh install/reinstall resets Android's permission state
    // independent of the app's own persisted settings, and schedule() throws
    // if it's not granted yet. Check for real before ever calling it.
    const reconcileIfPermitted = async (): Promise<void> => {
      // With the mirror active the calendar provider alarms these events, so
      // scheduling our own would double-notify. Drop what we already queued
      // (this also covers the moment the mirror first becomes active) and
      // leave the queue empty until it stops being active. The provider has no
      // task table, though, so task due reminders are still ours to schedule.
      if (providerOwnsReminders && taskDueReminders.length === 0) {
        await cancelAllNativeReminders()
        return
      }
      const granted = await checkNativeReminderPermission()
      if (granted && !cancelled) {
        await reconcileNativeReminders(providerOwnsReminders ? taskDueReminders : reminderEvents)
      }
    }
    // Debounced because this effect re-runs on every event mutation, and a sync
    // writes events one at a time.
    const scheduleReconcile = (): void => {
      clearTimeout(debounceId)
      debounceId = setTimeout(() => {
        if (!cancelled) void reconcileIfPermitted()
      }, RECONCILE_DEBOUNCE_MS)
    }

    void registerReminderActions()
    scheduleReconcile()
    const removeListener = listenForReminderActions()

    const appStateListenerPromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      // Returning to the foreground is a user-visible moment, not a write
      // storm — reconcile immediately rather than waiting out the debounce.
      if (isActive && !cancelled) void reconcileIfPermitted()
    })

    return () => {
      cancelled = true
      clearTimeout(debounceId)
      removeListener()
      void appStateListenerPromise.then((handle) => handle.remove())
    }
  }, [reminderEvents, taskDueReminders, enableNotifications, providerOwnsReminders])

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return

    if (!enableNotifications) {
      hadPermission.current = false
      // Stop checking but do NOT clear the map — preserve already-fired
      // reminders so they don't duplicate when re-enabled.
      return
    }

    if (!isDesktop && getNotificationPermission() !== 'granted') return

    const checkReminders = (): void => {
      const now = new Date()
      const checkWindowStart = addMinutes(now, -1)
      const checkWindowEnd = addMinutes(now, 1)
      // R5.1 — also accept triggers in the last 12h that have never been
      // shown. This handles laptop sleep / app backgrounded scenarios
      // where the 1-minute window would have been missed. The condition
      // below uses the `neverShown` flag (instead of expanding the
      // checkWindowStart) so the 1-minute window still applies to
      // re-shown triggers (event edits), preserving the dedup contract.
      // The catch-up window is non-empty whenever CATCH_UP_WINDOW_HOURS
      // > 1 minute (always true with the 12h default), so we skip the
      // redundant `isAfter(catchUpCutoff, ...)` guard and just rely on
      // the two `isAfter` checks in the inner loop to bound the window.
      const catchUpCutoff = addHours(now, -CATCH_UP_WINDOW_HOURS)

      const cutoff = catchUpCutoff.getTime()
      const history = shownReminders.current
      for (const [id, timestamp] of history) if (timestamp <= cutoff) history.delete(id)
      if (!legacyChecked.current) {
        legacyChecked.current = true
        if (purgeLegacyShownReminders(cutoff)) legacyCatchUpFloor.current = now.getTime()
      }
      const persisted = readShownReminders(cutoff)
      const fired = new Map<string, number>()
      reminderEvents.forEach((event) => {
        const reminders = getEffectiveReminders(event)

        if (reminders.length === 0) return

        reminders.forEach((reminder) => {
          // TZID events store naive wall clocks in the event zone — resolve
          // them to the true instant via toEventInstant instead of parsing the
          // wall clock as device-local (on a New York device a Copenhagen
          // 10:00 event used to fire at 10:00 New York time, 6h late).
          // All-day events keep their calendar-date behavior — no conversion,
          // because toEventInstant would shift a date-only value a day west of
          // UTC.
          const startInstant = event.isAllDay
            ? parseISO(event.start)
            : toEventInstant(event.start, event.timezone)
          const reminderTime = new Date(startInstant.getTime() - reminder.minutesBefore * 60_000)

          const notificationId = createNotificationId(event.id, reminder)
          const triggerTimestamp = reminderTime.getTime()
          const previousTimestamp = history.get(notificationId) ?? persisted.get(notificationId)
          const neverShown = previousTimestamp === undefined

          const inLiveWindow = isWithinInterval(reminderTime, {
            start: checkWindowStart,
            end: checkWindowEnd,
          })
          // R5.1 — catch-up window: trigger in (catchUpCutoff, checkWindowStart)
          // and never shown. The stored history survives a browser reload.
          const inCatchUpWindow =
            neverShown &&
            isAfter(reminderTime, catchUpCutoff) &&
            isAfter(checkWindowStart, reminderTime)

          const shouldFire =
            (inLiveWindow || inCatchUpWindow) &&
            // Fire if never shown, or if the trigger time changed (event was edited)
            (neverShown || previousTimestamp !== triggerTimestamp)

          if (shouldFire) {
            history.set(notificationId, triggerTimestamp)
            fired.set(notificationId, triggerTimestamp)

            // Already announced under the old key format: record it, stay quiet.
            if (inCatchUpWindow && triggerTimestamp <= legacyCatchUpFloor.current) return

            const body = reminderBody(event)

            showNotification(event.title, body, event.id, event.start)

            // Show in-app snooze toast
            toast(`⏰ ${event.title}`, {
              id: notificationId,
              description: body,
              duration: 10000,
              action: {
                label: i18n.t('errors:reminder.snooze5m'),
                onClick: () => {
                  snoozeReminder(event.id, event.start, event.title, body, 5)
                },
              },
            })
          }
        })
      })
      if (fired.size) recordShownReminders(fired, cutoff)
    }

    const checkSnoozed = (): void => {
      const due = getDueSnoozedReminders()
      due.forEach((snoozed) => {
        showNotification(snoozed.title, snoozed.body, snoozed.eventId, snoozed.eventDate)
        toast(`⏰ ${snoozed.title}`, {
          id: `snoozed-${snoozed.eventId}-${snoozed.eventDate}`,
          description: snoozed.body,
          duration: 8000,
          action: {
            label: i18n.t('common:actions.view'),
            onClick: () => {
              const eventDateStr = snoozed.eventDate.split('T')[0]
              window.location.href = withBase(`/?date=${eventDateStr}&event=${snoozed.eventId}`)
            },
          },
        })
      })
    }

    const poll = (): void => {
      // The OS can revoke permission without a visibility or Settings event.
      // Neither shown history nor the destructive snooze read may run then.
      if (isDesktop && getNotificationPermission() !== 'granted') return
      checkReminders()
      checkSnoozed()
    }
    // The desktop owner can start hidden. Keep exactly one timer in the tray.
    // A normal browser tab can suspend this work until it becomes visible.
    let intervalId: ReturnType<typeof setInterval> | undefined
    const refreshPolling = (): void => {
      // After a grant keep checking permission across silent revocations,
      // including when event edits recreate this effect in the tray.
      if (isDesktop && getNotificationPermission() === 'granted') hadPermission.current = true
      if (isDesktop ? !hadPermission.current : document.hidden) {
        clearInterval(intervalId)
        intervalId = undefined
      } else {
        if (!document.hidden || intervalId === undefined) poll()
        intervalId ??= setInterval(poll, CHECK_INTERVAL_MS)
      }
    }
    refreshPolling()
    if (isDesktop) {
      window.addEventListener('focus', refreshPolling)
      window.addEventListener(NOTIFICATION_PERMISSION_CHANGE, refreshPolling)
    }
    document.addEventListener('visibilitychange', refreshPolling)

    return () => {
      clearInterval(intervalId)
      if (isDesktop) {
        window.removeEventListener('focus', refreshPolling)
        window.removeEventListener(NOTIFICATION_PERMISSION_CHANGE, refreshPolling)
      }
      document.removeEventListener('visibilitychange', refreshPolling)
    }
  }, [reminderEvents, enableNotifications])
}
