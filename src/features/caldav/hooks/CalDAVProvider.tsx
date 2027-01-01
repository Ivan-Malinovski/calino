import { usePush } from '@/features/desktop/push/useDesktopPush'
import { useEffect, useEffectEvent, type ReactNode, type JSX } from 'react'
import { isOpenPage } from '@/features/desktop/openPage'
import { isDesktop } from '@/features/desktop/tauri'
import { useConfigStore } from '@/store/configStore'
import { useSettingsStore } from '@/store/settingsStore'
import { onDisplaySync, trackTabWork } from '@/lib/tabSession'
import { hasSyncAccess } from './syncAccess'
import { CalDAVContext } from './calDAVContext'
import { useCalDAVInstance } from './useCalDAV'
import { useTabWriter } from '@/hooks/useTabWriter'
import { useJmapPush } from './useJmapPush'

function canRefresh(): boolean {
  const config = useConfigStore.getState()
  return hasSyncAccess() && navigator.onLine && config.configLoaded && !config.runtimeConfigFailed
}

function useScheduledRefresh(enabled: boolean, caldav: ReturnType<typeof useCalDAVInstance>) {
  const minutes = useSettingsStore((s) => s.desktopRefreshMinutes)
  const connected = caldav.accounts.length > 0
  const refresh = useEffectEvent(async (active: () => boolean) => {
    if (!active() || caldav.syncState.status === 'syncing') return false
    await caldav.syncAll({ active })
    return active()
  })

  useEffect(() => {
    if (!enabled || !connected || !minutes) return
    const interval = minutes * 60_000
    let due = Date.now() + interval
    let disposed = false
    let busy = false
    let failures = 0
    let timer: number
    const active = () => !disposed && canRefresh()
    const check = async () => {
      if (disposed || busy) return
      if (Date.now() < due) {
        window.clearTimeout(timer)
        timer = window.setTimeout(check, Math.min(interval, due - Date.now()))
        return
      }
      // A hidden browser tab stays overdue and catches up when it is shown.
      if (!isDesktop && document.hidden) return
      busy = true
      try {
        if (await refresh(active)) {
          failures = 0
          due = Date.now() + interval
        }
      } catch {
        if (!active()) return
        // syncAll reports account failures. Avoid prompting or retrying on every focus.
        failures = Math.min(failures + 1, 3)
        due = Date.now() + Math.min(interval * 2 ** failures, 60 * 60_000)
      } finally {
        busy = false
        if (!disposed) {
          window.clearTimeout(timer)
          // Stay overdue while offline or locked so restoration can retry immediately.
          timer = window.setTimeout(check, Math.max(30_000, due - Date.now()))
        }
      }
    }
    const visible = () => {
      if (!document.hidden) void check()
    }
    timer = window.setTimeout(check, interval)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled, connected, minutes])
}

/**
 * Creates the one CalDAV instance the whole app shares.
 *
 * `useCalDAVInstance` owns real work on mount — loading accounts, probing each
 * account for CardDAV support, and a 30s retry timer for pending changes — so
 * every component that called it directly paid that cost again. With ~20
 * consumers (down to `EventCard`, one per rendered event) that meant duplicated
 * timers and a burst of network probes whenever a subtree remounted, such as a
 * viewport resize crossing the mobile breakpoint. Mount this once, near the
 * root, and every consumer reads the same state and callbacks.
 */
export function CalDAVProvider({
  children,
  display = false,
}: {
  children: ReactNode
  display?: boolean
}): JSX.Element {
  const caldav = useCalDAVInstance()
  const writer = useTabWriter()
  // DisplayAgenda owns its own provisioning, feed and calendar retry cycle.
  const live = isOpenPage() && writer && !display
  useScheduledRefresh(live, caldav)
  usePush(live, caldav)
  const refresh = useEffectEvent(async () => {
    if (caldav.syncState.status === 'syncing') return
    try {
      await caldav.retryProvisioning()
      await caldav.syncAll()
    } catch {
      // The CalDAV hook reports failed requests in syncState.
    }
  })
  useEffect(() => onDisplaySync(() => void trackTabWork(refresh())), [])
  useJmapPush(writer ? caldav.accounts : [], caldav.syncAccount)
  return <CalDAVContext.Provider value={caldav}>{children}</CalDAVContext.Provider>
}
