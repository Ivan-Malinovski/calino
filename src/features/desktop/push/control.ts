import { create } from 'zustand'
import type { SessionStatus } from './session'
import { wipePushStorage, type PushConfig } from './store'

// Used before changing credentials and from the tab lock, so this module must
// not import account, config or provider implementations. Memory only.
interface Handlers {
  /** Close streams at once. Registrations stay for the next writer or restart. */
  stop: () => void
  /** Close the account's stream and remove its registrations while the credentials still work. */
  revoke: (accountId: string) => Promise<void>
  resume: (accountId: string) => void
  configure: (change: (config: PushConfig) => PushConfig) => Promise<void>
  /** Retry unfinished cleanup now. */
  retry: () => Promise<void>
  reset: () => Promise<void>
}

/** Registrations that could not be removed, and when the server drops them. */
export interface Unresolved {
  accountId: string
  count: number
  until: number
}

interface State {
  /** This browser or desktop build can use push at all. */
  supported?: boolean
  /** Only in the editing tab. */
  handlers?: Handlers
  config?: PushConfig
  accounts: Record<string, SessionStatus>
  unresolved: Unresolved[]
  storageFailed: boolean
}
export const usePushControl = create<State>(() => ({
  accounts: {},
  unresolved: [],
  storageFailed: false,
}))

export function stopPush() {
  usePushControl.getState().handlers?.stop()
}

/** Keeps push off for one account until `resume`, so an edit cannot race it. */
export async function suspendPush(accountId: string): Promise<(() => void) | undefined> {
  const { handlers } = usePushControl.getState()
  if (!handlers) return
  await handlers.revoke(accountId)
  return () => handlers.resume(accountId)
}

/** An edit can run right after a handover, before this tab's manager is up. */
export async function configurePush(change: (config: PushConfig) => PushConfig) {
  const handlers =
    usePushControl.getState().handlers ??
    (await new Promise<Handlers>((resolve, reject) => {
      const timer = setTimeout(() => {
        detach()
        reject(new Error('Push is not available'))
      }, 10000)
      const detach = usePushControl.subscribe((state) => {
        if (!state.handlers) return
        clearTimeout(timer)
        detach()
        resolve(state.handlers)
      })
    }))
  await handlers.configure(change)
}

/** Removes registrations where possible, then every trace on this device. */
export async function resetPush() {
  await usePushControl.getState().handlers?.reset()
  await wipePushStorage()
}
