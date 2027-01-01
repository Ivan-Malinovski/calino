import { useLayoutEffect, useRef } from 'react'
import { hasSyncAccess } from '@/features/caldav/hooks/syncAccess'
import type { UseCalDAVReturn } from '@/features/caldav/hooks/useCalDAV'
import { getAccountById, getCalendarsByAccountId } from '@/features/caldav/sync/accountStorage'
import { subscribeTab } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { startPush, stopDesktopPush, usePushControl } from './control'
import { current, type Target } from './dav'
import { validOrigin } from './protocol'
import { available, subscribeDesktop } from './subscription'

function allowed(target: Target) {
  const config = useConfigStore.getState()
  return (
    hasSyncAccess() &&
    config.configLoaded &&
    !config.runtimeConfigFailed &&
    current(target, getAccountById(target.accountId), getCalendarsByAccountId(target.accountId))
  )
}

export function useDesktopPush(enabled: boolean, caldav: UseCalDAVReturn) {
  const sync = useRef(caldav.syncAccount)
  useLayoutEffect(() => {
    sync.current = caldav.syncAccount
    const { selection } = usePushControl.getState()
    if (selection && !allowed(selection.target)) void stopDesktopPush()
  }, [caldav.syncAccount, caldav.accounts, caldav.calendars])

  useLayoutEffect(() => {
    if (!enabled) return
    let mounted = true
    const stop = () => {
      void stopDesktopPush()
    }
    const check = () => {
      const { selection } = usePushControl.getState()
      if (selection && !allowed(selection.target)) stop()
    }
    const unsubscribe = subscribeTab(check)
    const detach = useConfigStore.subscribe(check)
    window.addEventListener('pagehide', stop)
    void available().then((supported) => {
      if (!mounted || !supported) return
      usePushControl.setState({
        start(selection) {
          const { target, origin } = selection
          if (!mounted || !allowed(target) || !validOrigin(origin, target.serverUrl)) return
          startPush(selection, () =>
            subscribeDesktop(
              target,
              origin,
              (id) => sync.current(id),
              (status) => usePushControl.setState({ status })
            )
          )
        },
      })
    })
    return () => {
      mounted = false
      unsubscribe()
      detach()
      window.removeEventListener('pagehide', stop)
      usePushControl.setState({ start: undefined })
      stop()
    }
  }, [enabled])
}
