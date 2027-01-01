import { isOpenPage } from '@/features/desktop/openPage'
import { usePush } from '@/features/desktop/push/useDesktopPush'
import { useEffect, useEffectEvent, type ReactNode, type JSX } from 'react'
import { onDisplaySync, trackTabWork } from '@/lib/tabSession'
import { CalDAVContext } from './calDAVContext'
import { useCalDAVInstance } from './useCalDAV'
import { useTabWriter } from '@/hooks/useTabWriter'
import { useAutoSync } from './useAutoSync'
import { useJmapPush } from './useJmapPush'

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
  useAutoSync(writer && !display, caldav)
  usePush(isOpenPage() && writer && !display, caldav)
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
