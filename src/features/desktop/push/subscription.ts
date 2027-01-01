import { getCredentialById } from '@/features/caldav/client/credentials'
import { hasSyncAccess } from '@/features/caldav/hooks/syncAccess'
import { currentAccountSync } from '@/features/caldav/hooks/useCalDAV'
import { getAccountById, getCalendarsByAccountId } from '@/features/caldav/sync/accountStorage'
import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { isDesktop } from '../tauri'
import { current, davRegistration, type Target } from './dav'
import { startSession, type Status } from './session'
import { listen } from './stream'

// Session-only. The main CalDAV provider must own the returned disposer and
// call it on disable, deselection, removal, lock or writer handover.
export function subscribeDesktop(
  selection: Target,
  origin: string,
  syncAccount: (id: string) => Promise<void>,
  status: (value: Status) => void
) {
  const target = { ...selection }
  const { accountId } = target
  let disposed = false
  const active = () => {
    const config = useConfigStore.getState()
    return (
      !disposed &&
      isDesktop &&
      hasSyncAccess() &&
      config.configLoaded &&
      !config.runtimeConfigFailed &&
      current(target, getAccountById(accountId), getCalendarsByAccountId(accountId))
    )
  }
  async function sync() {
    while (active()) {
      const running = currentAccountSync(accountId)
      if (!running) return syncAccount(accountId)
      await Promise.allSettled([running])
    }
  }
  async function begin() {
    if (!active()) return
    status('connecting')
    const credential = await getCredentialById(target.credentialId)
    if (!active()) return
    if (!credential) throw new Error('Missing credential')
    const dav = davRegistration(target, credential, active)
    return startSession({
      origin,
      listen,
      status,
      active,
      sync,
      dav: {
        discover: () => trackTabWork(dav.discover()),
        register: (endpoint, receiver) => trackTabWork(dav.register(endpoint, receiver)),
        remove: () => (isWriter() ? trackTabWork(dav.remove()) : Promise.resolve()),
      },
    })
  }
  const startup = begin().catch(() => {
    if (active()) status('failed')
  })
  return async () => {
    if (disposed) return
    disposed = true
    const stop = await startup
    try {
      await stop?.()
      status('off')
    } catch {
      status('cleanupFailed')
    }
  }
}
