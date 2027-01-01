import { getCredentialById } from '@/features/caldav/client/credentials'
import { hasSyncAccess } from '@/features/caldav/hooks/syncAccess'
import { currentAccountSync } from '@/features/caldav/hooks/useCalDAV'
import { getAccountById, getCalendarsByAccountId } from '@/features/caldav/sync/accountStorage'
import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { invoke, isDesktop } from '../tauri'
import { validOrigin } from './protocol'
import { current, davRegistration, type Target } from './dav'
import { startSession, type Status } from './session'
import { listen } from './stream'

export async function available() {
  if (!isDesktop || !invoke) return false
  try {
    return (await invoke('push_available', {})) === true
  } catch {
    return false
  }
}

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
  let stop: ReturnType<typeof startSession> | undefined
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
  async function begin() {
    if (!active() || !validOrigin(origin, target.serverUrl) || !(await available()) || !active())
      throw new Error('Unavailable')
    status('connecting')
    const credential = await getCredentialById(target.credentialId)
    if (!active()) return
    if (!credential) throw new Error('Missing credential')
    const dav = davRegistration(target, credential, active)
    stop = startSession({
      origin,
      listen,
      status,
      active,
      sync: () => syncAccount(accountId),
      inFlight: () => currentAccountSync(accountId),
      dav: {
        discover: () => trackTabWork(dav.discover()),
        register: (endpoint, receiver) => trackTabWork(dav.register(endpoint, receiver)),
        remove: async () => {
          if (!isWriter()) throw new Error('Writer changed')
          await trackTabWork(dav.remove())
        },
      },
    })
  }
  void begin().catch(() => {
    if (active()) status('failed')
  })
  return async () => {
    if (disposed) return
    disposed = true
    try {
      await stop?.()
      status('off')
    } catch {
      status('cleanupFailed')
    }
  }
}
