import { useTabWriter } from '@/hooks/useTabWriter'
import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useProvisioning } from '@/hooks/useProvisioning'
import { useState, useCallback, useEffect } from 'react'
import { createUuid } from '@/lib/uuid'
import i18n from '@/lib/i18n'
import type { Calendar, CalendarEvent } from '@/types'
import { fetchWebcalIcs, normalizeWebcalUrl } from '../fetchWebcal'
import { parseICALDataAsync } from '@/features/caldav/adapter/iCalendarAdapter'
import * as storage from '../subscriptionStorage'
import { WEBCAL_SUBSCRIPTIONS_CHANGED } from '../serverSubscriptions'
import type { WebcalSubscription } from '../types'
import {
  useCalendarStore,
  selectAddCalendar,
  selectDeleteCalendar,
  selectUpdateCalendar,
  selectApplyEventChanges,
} from '@/store/calendarStore'
import { useConfigStore } from '@/store/configStore'
import { withProgress } from '@/store/progressStore'

// Module-level guard: useWebcalSubscriptions() may be instantiated in
// multiple components (settings panel, sidebar), same reasoning as
// autoConnectDone in useCalDAV.ts.
let webcalAutoConnectDone = false

// How often we check whether any subscription is due for a refresh — not
// the refresh interval itself, which is per-subscription.
const DUE_CHECK_INTERVAL_MS = 5 * 60 * 1000

export interface AddWebcalSubscriptionOptions {
  url: string
  name: string
  color: string
  refreshIntervalMinutes: number
  proxyUrl?: string | null
  isPreconfigured?: boolean
  /** Opt in to the publisher's VALARMs. Absent/false = muted (the default). */
  notifyReminders?: boolean
}

export interface UpdateWebcalSubscriptionOptions {
  url: string
  name: string
  color: string
  refreshIntervalMinutes: number
  proxyUrl?: string | null
  notifyReminders: boolean
}

interface UseWebcalSubscriptionsReturn {
  subscriptions: WebcalSubscription[]
  provisioningFailed: boolean
  retryProvisioning: () => Promise<void>
  addSubscription: (options: AddWebcalSubscriptionOptions) => Promise<WebcalSubscription>
  updateSubscription: (id: string, options: UpdateWebcalSubscriptionOptions) => Promise<void>
  removeSubscription: (id: string) => void
  syncSubscription: (id: string) => Promise<void>
  syncAll: (options?: { silent?: boolean }) => Promise<void>
}

function isDue(subscription: WebcalSubscription): boolean {
  if (!subscription.lastFetchedAt) return true
  const last = new Date(subscription.lastFetchedAt).getTime()
  const dueAt = last + subscription.refreshIntervalMinutes * 60_000
  return Date.now() >= dueAt
}

export function useWebcalSubscriptions(): UseWebcalSubscriptionsReturn {
  const writer = useTabWriter()
  const [subscriptions, setSubscriptions] = useState<WebcalSubscription[]>([])

  const storeAddCalendar = useCalendarStore(selectAddCalendar)
  const storeDeleteCalendar = useCalendarStore(selectDeleteCalendar)
  const storeUpdateCalendar = useCalendarStore(selectUpdateCalendar)
  const applyEventChanges = useCalendarStore(selectApplyEventChanges)

  useEffect(() => {
    const reload = (): void => setSubscriptions(storage.getAllSubscriptions())
    reload()
    // A CalDAV sync can add or remove server-held subscriptions on its own.
    window.addEventListener(WEBCAL_SUBSCRIPTIONS_CHANGED, reload)
    return () => window.removeEventListener(WEBCAL_SUBSCRIPTIONS_CHANGED, reload)
  }, [writer])

  const addSubscription = useCallback(
    async (options: AddWebcalSubscriptionOptions): Promise<WebcalSubscription> => {
      const normalizedUrl = normalizeWebcalUrl(options.url)
      // The feed lives on someone else's server and a big ICS takes a while to
      // parse, so narrate both stages rather than leaving the dialog silent.
      return withProgress(i18n.t('calendar:ui.webcal.adding'), async (report) => {
        const icsText = await fetchWebcalIcs(normalizedUrl, options.proxyUrl)
        report({ label: i18n.t('calendar:ui.webcal.importing') })
        const calendarId = createUuid()
        const events = await parseICALDataAsync(icsText, calendarId)

        const calendar: Calendar = {
          id: calendarId,
          name: options.name,
          color: options.color,
          isVisible: true,
          isDefault: false,
          showTasksInViews: true,
          source: 'webcal',
          readOnly: true,
          notifyReminders: options.notifyReminders === true,
        }
        storeAddCalendar(calendar)
        applyEventChanges({ upserts: events, deleteIds: [] })

        const saved = storage.saveSubscription({
          calendarId,
          name: options.name,
          url: normalizedUrl,
          refreshIntervalMinutes: options.refreshIntervalMinutes,
          proxyUrl: options.proxyUrl ?? null,
          isPreconfigured: options.isPreconfigured,
        })
        storage.updateSubscription(saved.id, { lastFetchedAt: new Date().toISOString() })
        const withFetchTime = { ...saved, lastFetchedAt: new Date().toISOString() }
        setSubscriptions((prev) => [...prev, withFetchTime])
        return withFetchTime
      })
    },
    [storeAddCalendar, applyEventChanges]
  )

  const replaceSubscriptionEvents = useCallback(
    (calendarId: string, freshEvents: CalendarEvent[]): void => {
      const freshById = new Map(freshEvents.map((e) => [e.id, e]))
      const existingEvents = useCalendarStore
        .getState()
        .events.filter((e) => e.calendarId === calendarId)
      const existingById = new Map(existingEvents.map((e) => [e.id, e]))

      const upserts: typeof freshEvents = []
      for (const [eventId, event] of freshById) {
        const existing = existingById.get(eventId)
        if (!existing) {
          upserts.push(event)
        } else if (
          // #112 — a feed without CREATED parses to `created: undefined`,
          // while the stored copy carries the stamp we gave it on first
          // sight. Comparing those directly reports every event as changed
          // on every refresh, so hold the local stamps steady here; the
          // store keeps them anyway.
          JSON.stringify(existing) !==
          JSON.stringify({
            ...event,
            created: event.created ?? existing.created,
            lastModified: event.lastModified ?? existing.lastModified,
          })
        ) {
          upserts.push(event)
        }
      }
      const deleteIds = [...existingById.keys()].filter((eventId) => !freshById.has(eventId))
      applyEventChanges({ upserts, deleteIds })
    },
    [applyEventChanges]
  )

  const updateSubscription = useCallback(
    async (id: string, options: UpdateWebcalSubscriptionOptions): Promise<void> => {
      const subscription = storage.getSubscriptionById(id)
      if (!subscription) return

      const normalizedUrl =
        subscription.isPreconfigured || subscription.serverAccountId
          ? subscription.url
          : normalizeWebcalUrl(options.url)
      const nextProxy = options.proxyUrl ?? null
      const feedChanged =
        normalizedUrl !== subscription.url || nextProxy !== (subscription.proxyUrl ?? null)

      const applyMeta = (extra?: { lastFetchedAt?: string; lastError?: string | null }): void => {
        storeUpdateCalendar(subscription.calendarId, {
          name: options.name,
          color: options.color,
          notifyReminders: options.notifyReminders,
        })
        storage.updateSubscription(id, {
          name: options.name,
          url: normalizedUrl,
          refreshIntervalMinutes: options.refreshIntervalMinutes,
          proxyUrl: nextProxy,
          ...extra,
        })
        setSubscriptions((prev) =>
          prev.map((s) =>
            s.id === id
              ? {
                  ...s,
                  name: options.name,
                  url: normalizedUrl,
                  refreshIntervalMinutes: options.refreshIntervalMinutes,
                  proxyUrl: nextProxy,
                  ...extra,
                }
              : s
          )
        )
      }

      if (!feedChanged) {
        applyMeta()
        return
      }

      await withProgress(i18n.t('calendar:ui.webcal.updating'), async (report) => {
        const icsText = await fetchWebcalIcs(normalizedUrl, nextProxy)
        report({ label: i18n.t('calendar:ui.webcal.importing') })
        const freshEvents = await parseICALDataAsync(icsText, subscription.calendarId)
        replaceSubscriptionEvents(subscription.calendarId, freshEvents)
        applyMeta({ lastFetchedAt: new Date().toISOString(), lastError: null })
      })
    },
    [storeUpdateCalendar, replaceSubscriptionEvents]
  )

  const removeSubscription = useCallback(
    (id: string): void => {
      const subscription = storage.getSubscriptionById(id)
      if (!subscription) return
      storeDeleteCalendar(subscription.calendarId)
      storage.deleteSubscription(id)
      setSubscriptions((prev) => prev.filter((s) => s.id !== id))
    },
    [storeDeleteCalendar]
  )

  // Progress-free core, so `syncAll` can report one task for the whole loop
  // instead of one per subscription.
  const runSync = useCallback(
    async (id: string, report?: (patch: { label?: string }) => void): Promise<void> => {
      const subscription = storage.getSubscriptionById(id)
      if (!subscription) return

      try {
        const icsText = await fetchWebcalIcs(subscription.url, subscription.proxyUrl)
        report?.({ label: i18n.t('calendar:ui.webcal.importing') })
        const freshEvents = await parseICALDataAsync(icsText, subscription.calendarId)
        replaceSubscriptionEvents(subscription.calendarId, freshEvents)

        const now = new Date().toISOString()
        storage.updateSubscription(id, { lastFetchedAt: now, lastError: null })
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, lastFetchedAt: now, lastError: null } : s))
        )
      } catch (error) {
        const message =
          error instanceof Error ? error.message : i18n.t('calendar:ui.webcal.refreshFailed')
        storage.updateSubscription(id, { lastError: message })
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, lastError: message } : s))
        )
      }
    },
    [replaceSubscriptionEvents]
  )

  const syncSubscription = useCallback(
    (id: string): Promise<void> =>
      withProgress(i18n.t('calendar:ui.webcal.refreshing'), (report) => runSync(id, report)),
    [runSync]
  )

  // `silent` is for the timer below: nobody is waiting on a background refresh,
  // so it must not pop the pill over whatever the user is actually doing.
  const syncAll = useCallback(
    async (options?: { silent?: boolean }): Promise<void> => {
      const due = storage.getAllSubscriptions().filter(isDue)
      if (due.length === 0) return
      const run = async (report: (patch: { done?: number; total?: number }) => void) => {
        report({ done: 0, total: due.length })
        for (const [index, subscription] of due.entries()) {
          await runSync(subscription.id)
          report({ done: index + 1, total: due.length })
        }
      }
      if (options?.silent) {
        await run(() => {})
        return
      }
      await withProgress(i18n.t('calendar:ui.webcal.refreshingAll'), run)
    },
    [runSync]
  )

  // Background refresh — checks periodically which subscriptions are due.
  useEffect(() => {
    if (!writer) return
    const interval = setInterval(() => {
      if (isWriter()) void trackTabWork(syncAll({ silent: true }))
    }, DUE_CHECK_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [syncAll, writer])

  // Auto-subscribe to preconfigured webcal feeds (calino.config.json) once
  // the master password unlocks them — mirrors useCalDAV.ts's CalDAV
  // auto-connect effect.
  const isUnlocked = useConfigStore((state) => state.isUnlocked)
  const hasPreconfiguredWebcal = useConfigStore((state) => state.hasPreconfiguredWebcal)

  const applyFeeds = useCallback(
    async (retry?: ReadonlySet<number>) => {
      const failures = new Map<number, unknown>()
      const { isUnlocked, decryptedWebcalSubscriptions } = useConfigStore.getState()
      if (!isUnlocked) return failures
      for (const [index, entry] of decryptedWebcalSubscriptions.entries()) {
        if (retry && !retry.has(index)) continue
        const normalizedUrl = normalizeWebcalUrl(entry.url)
        const alreadySubscribed = storage.getAllSubscriptions().some((s) => s.url === normalizedUrl)
        if (alreadySubscribed) continue

        console.log(`[Webcal] Auto-subscribing to preconfigured feed: ${entry.name}`)
        try {
          await addSubscription({
            url: normalizedUrl,
            name: entry.name,
            color: '#4285F4',
            refreshIntervalMinutes: entry.refreshIntervalMinutes ?? 60,
            proxyUrl: entry.proxyUrl,
            isPreconfigured: true,
          })
        } catch (err) {
          failures.set(index, err)
          console.error(`[Webcal] Failed to auto-subscribe ${entry.name}:`, err)
        }
      }
      return failures
    },
    [addSubscription]
  )
  const {
    start,
    failed: provisioningFailed,
    retry: retryProvisioning,
  } = useProvisioning(applyFeeds)

  useEffect(() => {
    if (!writer || !isUnlocked || !hasPreconfiguredWebcal || webcalAutoConnectDone) return
    webcalAutoConnectDone = true
    void start()
  }, [start, isUnlocked, hasPreconfiguredWebcal, writer])

  return {
    subscriptions,
    provisioningFailed,
    retryProvisioning,
    addSubscription,
    updateSubscription,
    removeSubscription,
    syncSubscription,
    syncAll,
  }
}
