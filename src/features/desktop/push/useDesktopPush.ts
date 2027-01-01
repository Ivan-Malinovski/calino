import { useEffect, useLayoutEffect, useRef } from 'react'
import type { UseCalDAVReturn } from '@/features/caldav/hooks/useCalDAV'
import { subscribeTab } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { stopPush, usePushControl } from './control'
import { available, reconcile, startManager, wakeAll } from './subscription'

const RECHECK = 300000

/** Runs in the desktop app and in open browser tabs. Never in the background. */
export function usePush(enabled: boolean, caldav: UseCalDAVReturn) {
  const sync = useRef(caldav.syncAccount)
  useLayoutEffect(() => {
    sync.current = caldav.syncAccount
  }, [caldav.syncAccount])

  useEffect(() => {
    if (enabled) reconcile()
  }, [enabled, caldav.accounts, caldav.calendars])

  const supported = usePushControl((state) => state.supported)
  useEffect(() => {
    void available().then((supported) => usePushControl.setState({ supported }))
  }, [])

  useEffect(() => {
    if (!enabled || !supported) return
    const visible = () => {
      if (!document.hidden) wakeAll()
    }
    const stopManager = startManager((id) => sync.current(id, false))
    const unsubscribe = subscribeTab(reconcile)
    const detach = useConfigStore.subscribe(reconcile)
    const timer = window.setInterval(reconcile, RECHECK)
    window.addEventListener('pagehide', stopPush)
    window.addEventListener('pageshow', reconcile)
    window.addEventListener('online', wakeAll)
    document.addEventListener('visibilitychange', visible)
    return () => {
      unsubscribe()
      detach()
      window.clearInterval(timer)
      window.removeEventListener('pagehide', stopPush)
      window.removeEventListener('pageshow', reconcile)
      window.removeEventListener('online', wakeAll)
      document.removeEventListener('visibilitychange', visible)
      stopManager()
    }
  }, [enabled, supported])
}
