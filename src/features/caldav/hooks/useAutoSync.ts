import { useEffect, useEffectEvent, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { isDesktop } from '@/features/desktop/tauri'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { useConfigStore } from '@/store/configStore'
import { useProgressStore } from '@/store/progressStore'
import { useSettingsStore } from '@/store/settingsStore'
import { hasSyncAccess } from './syncAccess'
import { hasSyncInFlight } from './syncActivity'
import type { useCalDAVInstance } from './useCalDAV'

/** Wait this long before looking again while something blocks an overdue sync. */
const RECHECK_MS = 30_000
/** Minimum time between two attempts, so a flapping connection cannot hammer servers. */
const ATTEMPT_GAP_MS = 60_000

function canRefresh(): boolean {
  const config = useConfigStore.getState()
  return (
    hasSyncAccess() &&
    navigator.onLine &&
    config.configLoaded &&
    !config.runtimeConfigFailed &&
    // The desktop app keeps syncing from the tray. A browser tab does not.
    (isDesktop || document.visibilityState === 'visible')
  )
}

/**
 * Fetches remote changes on this device's interval while the app is open.
 *
 * Catching up when a browser tab becomes visible again is based on Tianming
 * Zhuang's work (tmzhuang, #384). Android has its own native background sync.
 */
export function useAutoSync(enabled: boolean, caldav: ReturnType<typeof useCalDAVInstance>): void {
  const minutes = useSettingsStore((s) => s.autoSyncMinutes)
  // JMAP accounts are updated by push.
  const accountIds = caldav.accounts.filter((a) => a.protocol !== 'jmap').map((a) => a.id)
  const connected = accountIds.length > 0
  const [generation, setGeneration] = useState(0)
  const running = enabled && connected && minutes > 0 && !Capacitor.isNativePlatform()

  const isBusy = useEffectEvent(
    () =>
      // The statuses below turn idle before a sync has finished its last work.
      hasSyncInFlight() ||
      caldav.syncState.status === 'syncing' ||
      useCalDAVSyncStore.getState().status === 'syncing' ||
      useProgressStore.getState().tasks.length > 0
  )
  const sync = useEffectEvent((active: () => boolean) => caldav.syncAll({ active, accountIds }))

  useEffect(() => {
    if (!running) return
    const interval = minutes * 60_000
    let due = Date.now() + interval
    let lastAttempt = -Infinity
    let disposed = false
    let busy = false
    // Increasing this stops the current attempt before its next account, even
    // if the condition that stopped it has recovered by then.
    let attempt = 0
    let timer: number | undefined

    const schedule = (delay: number) => {
      window.clearTimeout(timer)
      if (!disposed) timer = window.setTimeout(check, delay)
    }

    async function check(): Promise<void> {
      if (disposed || busy) return
      const now = Date.now()
      // Do not wait longer than intended after the clock was set back.
      due = Math.min(due, now + interval)
      lastAttempt = Math.min(lastAttempt, now)
      const next = Math.max(due, lastAttempt + ATTEMPT_GAP_MS)
      if (now < next) return schedule(next - now)
      // Stay overdue, so the next opportunity catches up once.
      if (!canRefresh() || isBusy()) return schedule(RECHECK_MS)

      const current = ++attempt
      const active = () => !disposed && attempt === current && canRefresh()
      busy = true
      lastAttempt = now
      try {
        await sync(active)
        due = Date.now() + interval
      } catch {
        // syncAll reports account failures and gives every account its turn, so
        // one failing account does not slow down the others. A stopped attempt
        // did not reach every account and stays overdue.
        if (active()) due = Date.now() + interval
      } finally {
        busy = false
        schedule(Math.max(RECHECK_MS, due - Date.now()))
      }
    }

    const wake = () => void check()
    const revalidate = () => {
      if (!canRefresh()) attempt++
    }
    const onVisibility = () => {
      revalidate()
      wake()
    }
    const unsubscribeConfig = useConfigStore.subscribe(revalidate)
    // React can batch Off and On into one render, so watch the store itself.
    const unsubscribeSettings = useSettingsStore.subscribe((state, previous) => {
      if (state.autoSyncMinutes === previous.autoSyncMinutes) return
      disposed = true
      window.clearTimeout(timer)
      setGeneration((value) => value + 1)
    })

    schedule(interval)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', revalidate)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      unsubscribeConfig()
      unsubscribeSettings()
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('offline', revalidate)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [running, minutes, generation])
}
