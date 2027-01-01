import { AutoSyncSetting } from '@/features/settings/components/CalDAVSettings'
import { act, fireEvent, render } from '@testing-library/react'
import { Capacitor } from '@capacitor/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { useConfigStore } from '@/store/configStore'
import { useProgressStore } from '@/store/progressStore'
import { useSettingsStore } from '@/store/settingsStore'
import { CalDAVProvider } from '../CalDAVProvider'

const state = vi.hoisted(() => ({
  writer: true,
  desktop: true,
  syncAll: vi.fn(),
  accounts: [{ id: 'a' }] as { id: string; protocol?: string }[],
  syncState: { status: 'idle' },
}))
vi.mock('../useCalDAV', () => ({
  useCalDAVInstance: () => ({ ...state }),
  useCalDAV: () => ({ ...state }),
}))
vi.mock('../useJmapPush', () => ({ useJmapPush: vi.fn() }))
vi.mock('@/features/desktop/tauri', () => ({
  get isDesktop() {
    return state.desktop
  },
  invoke: vi.fn(),
}))
vi.mock('@/hooks/useTabWriter', () => ({ useTabWriter: () => state.writer }))

const minute = 60_000
const provider = () => <CalDAVProvider>{null}</CalDAVProvider>
const setVisible = (visible: boolean) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visible ? 'visible' : 'hidden')
  document.dispatchEvent(new Event('visibilitychange'))
}
const setMinutes = (autoSyncMinutes: 0 | 1 | 5) =>
  act(() => useSettingsStore.setState({ autoSyncMinutes }))
const activeOf = (call: number): (() => boolean) => state.syncAll.mock.calls[call][0].active
/** Make the next sweep wait, and return the function that ends it. */
const holdSync = () => {
  let finish!: () => void
  state.syncAll.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve
    })
  )
  return () => finish()
}

beforeEach(() => {
  vi.useFakeTimers()
  state.writer = true
  state.desktop = true
  state.accounts = [{ id: 'a' }]
  state.syncState = { status: 'idle' }
  state.syncAll.mockReset().mockResolvedValue(undefined)
  useConfigStore.setState({
    configLoaded: true,
    runtimeConfigFailed: false,
    hasPreconfiguredAccounts: false,
  })
  useCalDAVSyncStore.getState().setStatus('idle')
  useProgressStore.setState({ tasks: [] })
  useSettingsStore.getState().resetSettings()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('refreshes every five minutes even across renders and stops on unmount', async () => {
  const view = render(provider())
  await vi.advanceTimersByTimeAsync(4 * minute)
  view.rerender(provider())
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(6 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
  view.unmount()
  await vi.advanceTimersByTimeAsync(5 * minute)
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('does not automatically refresh while the hosted configuration is unavailable', async () => {
  useConfigStore.setState({ runtimeConfigFailed: true })
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  useConfigStore.setState({ runtimeConfigFailed: false })
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(0)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('waits offline, catches up once on restore and throttles focus and visibility', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  render(provider())
  await vi.advanceTimersByTimeAsync(6 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  online.mockReturnValue(true)
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(0)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  vi.setSystemTime(Date.now() + 6 * minute)
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('only schedules the interactive writer and respects Off and changes of interval', async () => {
  state.writer = false
  const view = render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  state.writer = true
  state.desktop = true
  view.rerender(<CalDAVProvider display>{null}</CalDAVProvider>)
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  state.writer = false
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  state.writer = true
  setMinutes(0)
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(10 * minute)
  window.dispatchEvent(new Event('online'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  setMinutes(1)
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('skips locked profiles and keeps the normal interval after a failure', async () => {
  useConfigStore.setState({ hasPreconfiguredAccounts: true, isUnlocked: false })
  // syncAll has given every account its turn by the time it rejects, so one
  // failing account must not delay the next turn of the healthy ones.
  state.syncAll.mockRejectedValue(new Error('unavailable'))
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  useConfigStore.setState({ hasPreconfiguredAccounts: false })
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(4 * minute)
  window.dispatchEvent(new Event('online'))
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(11 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(4)
})

it('does not overlap a slow sweep and invalidates its guard on handover', async () => {
  const finish = holdSync()
  const view = render(provider())
  await vi.advanceTimersByTimeAsync(15 * minute)
  window.dispatchEvent(new Event('online'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  const active = activeOf(0)
  expect(active()).toBe(true)
  state.writer = false
  view.rerender(provider())
  expect(active()).toBe(false)
  finish()
  await vi.advanceTimersByTimeAsync(10 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('stops a running sweep when Off and On arrive in one render', async () => {
  holdSync()
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  const active = activeOf(0)
  act(() => {
    useSettingsStore.setState({ autoSyncMinutes: 0 })
    useSettingsStore.setState({ autoSyncMinutes: 5 })
  })
  expect(active()).toBe(false)
  // The new generation waits a full interval of its own.
  await vi.advanceTimersByTimeAsync(4 * minute)
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
  expect(active()).toBe(false)
  expect(activeOf(1)()).toBe(true)
})

it('does not revive a sweep when a lost connection or lock recovers', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const finish = holdSync()
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  online.mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  online.mockReturnValue(true)
  window.dispatchEvent(new Event('online'))
  expect(activeOf(0)()).toBe(false)
  holdSync()
  finish()
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
  expect(activeOf(1)()).toBe(true)
  useConfigStore.setState({ hasPreconfiguredAccounts: true, isUnlocked: false })
  useConfigStore.setState({ hasPreconfiguredAccounts: false })
  expect(activeOf(1)()).toBe(false)
})

it('retries a cancelled sweep, but at most once a minute', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  state.syncAll.mockImplementationOnce(async () => {
    online.mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    throw new Error('Calendar sync cancelled')
  })
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  online.mockReturnValue(true)
  for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(minute - 1)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('stays quiet in a hidden browser tab and catches up once on return', async () => {
  state.desktop = false
  render(provider())
  setVisible(false)
  await vi.advanceTimersByTimeAsync(20 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  setVisible(true)
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(0)
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  // Returning before the next sync is due does nothing.
  setVisible(false)
  await vi.advanceTimersByTimeAsync(minute)
  setVisible(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('stops a browser sweep when its tab is hidden, but not a desktop one', async () => {
  holdSync()
  const desktop = render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  setVisible(false)
  expect(activeOf(0)()).toBe(true)
  desktop.unmount()

  state.desktop = false
  setVisible(true)
  holdSync()
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(activeOf(1)()).toBe(true)
  setVisible(false)
  setVisible(true)
  expect(activeOf(1)()).toBe(false)
})

it('waits for a manual sync or account edit before catching up', async () => {
  render(provider())
  useCalDAVSyncStore.getState().setStatus('syncing')
  await vi.advanceTimersByTimeAsync(5 * minute)
  window.dispatchEvent(new Event('focus'))
  useCalDAVSyncStore.getState().setStatus('idle')
  const task = useProgressStore.getState().begin('Saving account')
  window.dispatchEvent(new Event('focus'))
  expect(state.syncAll).not.toHaveBeenCalled()
  useProgressStore.getState().end(task)
  await vi.advanceTimersByTimeAsync(minute / 2)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('leaves JMAP accounts to push and Android to its native sync', async () => {
  state.accounts = [{ id: 'a' }, { id: 'j', protocol: 'jmap' }]
  const view = render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll.mock.calls[0][0].accountIds).toEqual(['a'])
  state.accounts = [{ id: 'j', protocol: 'jmap' }]
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(10 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  view.unmount()

  state.accounts = [{ id: 'a' }]
  state.desktop = false
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
  render(provider())
  await vi.advanceTimersByTimeAsync(10 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('applies the sync setting to the mounted provider and persists Off', async () => {
  const view = render(
    <CalDAVProvider>
      <AutoSyncSetting />
    </CalDAVProvider>
  )
  const select = view.getByRole('combobox')
  expect(select).toHaveValue('5')
  fireEvent.change(select, { target: { value: '1' } })
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  fireEvent.change(select, { target: { value: '0' } })
  await vi.advanceTimersByTimeAsync(10 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  expect(localStorage.setItem).toHaveBeenCalledWith(
    'calino-settings',
    expect.stringContaining('"autoSyncMinutes":0')
  )
})

it('refreshes a browser tab only while it is visible and catches up once', async () => {
  state.desktop = false
  setVisible(true)
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  setVisible(false)
  await vi.advanceTimersByTimeAsync(20 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  setVisible(true)
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(4 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(3)
})
