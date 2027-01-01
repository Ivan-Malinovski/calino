import { create } from 'zustand'
import type { Target } from './dav'
import type { Status } from './session'

// Memory only. This module is also used before changing credentials, so it
// must not import account, config or provider implementations.
type Selection = { target: Target; origin: string }
interface State {
  start?: (selection: Selection) => void
  selection?: Selection
  status: Status | 'stopping'
}
export const usePushControl = create<State>(() => ({ status: 'off' }))

let dispose: (() => Promise<void>) | undefined
let stopping: Promise<void> | undefined

export function startPush(selection: Selection, open: () => () => Promise<void>) {
  if (dispose || stopping) return
  usePushControl.setState({ selection, status: 'connecting' })
  dispose = open()
}

export function stopDesktopPush(accountId?: string): Promise<void> | undefined {
  const { selection } = usePushControl.getState()
  if (accountId && selection?.target.accountId !== accountId) return
  if (!dispose) return stopping
  const stop = dispose
  dispose = undefined
  stopping = stop().finally(() => {
    stopping = undefined
    usePushControl.setState({ selection: undefined })
  })
  usePushControl.setState({ status: 'stopping' })
  return stopping
}
