import { DesktopSettings } from '@/features/desktop/DesktopSettings'
import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useConfigStore } from '@/store/configStore'
import { useSettingsStore } from '@/store/settingsStore'
import { CalDAVProvider } from '../CalDAVProvider'

const state = vi.hoisted(() => ({
  writer: true,
  desktop: true,
  syncAll: vi.fn(),
  accounts: [{ id: 'a' }],
  syncState: { status: 'idle' },
}))
vi.mock('../useCalDAV', () => ({ useCalDAVInstance: () => ({ ...state }) }))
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
beforeEach(() => {
  vi.useFakeTimers()
  state.writer = true
  state.desktop = true
  state.syncAll.mockReset().mockResolvedValue(undefined)
  useConfigStore.setState({ configLoaded: true })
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
  const previous = useConfigStore.getState().runtimeConfigFailed
  try {
    useConfigStore.setState({ runtimeConfigFailed: true })
    render(provider())
    await vi.advanceTimersByTimeAsync(5 * minute)
    expect(state.syncAll).not.toHaveBeenCalled()
    useConfigStore.setState({ runtimeConfigFailed: false })
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(state.syncAll).toHaveBeenCalledTimes(1)
  } finally {
    useConfigStore.setState({ runtimeConfigFailed: previous })
  }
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
  state.desktop = true
  useSettingsStore.setState({ desktopRefreshMinutes: 0 })
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(10 * minute)
  window.dispatchEvent(new Event('online'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  useSettingsStore.setState({ desktopRefreshMinutes: 1 })
  view.rerender(provider())
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('skips locked profiles and defers the next attempt after failure', async () => {
  useConfigStore.setState({ hasPreconfiguredAccounts: true, isUnlocked: false })
  state.syncAll.mockRejectedValueOnce(new Error('unavailable'))
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).not.toHaveBeenCalled()
  useConfigStore.setState({ hasPreconfiguredAccounts: false })
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(9 * minute)
  window.dispatchEvent(new Event('online'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
})

it('does not overlap a slow sweep and invalidates its guard on handover', async () => {
  let finish!: () => void
  const slow = new Promise<void>((resolve) => {
    finish = resolve
  })
  state.syncAll.mockReturnValueOnce(slow)
  const view = render(provider())
  await vi.advanceTimersByTimeAsync(15 * minute)
  window.dispatchEvent(new Event('online'))
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  const { active } = state.syncAll.mock.calls[0][0]
  expect(active()).toBe(true)
  state.writer = false
  view.rerender(provider())
  expect(active()).toBe(false)
  finish()
  await vi.advanceTimersByTimeAsync(10 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
})

it('applies the desktop selector to the mounted provider and persists Off', async () => {
  const view = render(
    <CalDAVProvider>
      <DesktopSettings />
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
    expect.stringContaining('"desktopRefreshMinutes":0')
  )
})

it('refreshes a browser tab only while it is visible and catches up once', async () => {
  state.desktop = false
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  render(provider())
  await vi.advanceTimersByTimeAsync(5 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  hidden.mockReturnValue(true)
  await vi.advanceTimersByTimeAsync(20 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(1)
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(minute)
  expect(state.syncAll).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(4 * minute)
  expect(state.syncAll).toHaveBeenCalledTimes(3)
})
