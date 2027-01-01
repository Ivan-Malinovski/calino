import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '@/store/settingsStore'

const MINUTE = 60_000
const state = vi.hoisted(() => ({
  accounts: [{ id: 'a' }, { id: 'b' }],
  isDesktop: false,
  writer: true,
  rejected: new Set<string>(),
  syncAccount: vi.fn<(id: string) => Promise<void>>(),
}))
vi.mock('@/features/desktop/tauri', () => ({
  get isDesktop() {
    return state.isDesktop
  },
}))
vi.mock('@/hooks/useTabWriter', () => ({ useTabWriter: () => state.writer }))
vi.mock('../useCalDAV', () => ({
  useCalDAV: () => ({ accounts: state.accounts, syncAccount: state.syncAccount }),
  wasSignInRejected: (id: string) => state.rejected.has(id),
}))

import { useAutoSync } from '../useAutoSync'

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const synced = () => state.syncAccount.mock.calls.map(([id]) => id)
function setHidden(hidden: boolean): void {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden)
  document.dispatchEvent(new Event('visibilitychange'))
}
function setOnline(online: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

describe('useAutoSync', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    state.isDesktop = false
    state.writer = true
    state.rejected.clear()
    state.syncAccount.mockReset().mockResolvedValue()
    useSettingsStore.getState().resetSettings()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('syncs every account every 5 minutes by default, and not at once', async () => {
    renderHook(() => useAutoSync())
    await wait(5 * MINUTE - 1)
    expect(synced()).toEqual([])
    await wait(1)
    expect(synced()).toEqual(['a', 'b'])
    await wait(5 * MINUTE)
    expect(synced()).toEqual(['a', 'b', 'a', 'b'])
  })

  it('follows the setting, and off stops every trigger', async () => {
    renderHook(() => useAutoSync())
    act(() => useSettingsStore.getState().updateSettings({ autoSyncMinutes: 15 }))
    await wait(15 * MINUTE - 1)
    expect(synced()).toEqual([])
    await wait(1)
    expect(synced()).toEqual(['a', 'b'])

    act(() => useSettingsStore.getState().updateSettings({ autoSyncMinutes: 0 }))
    await wait(120 * MINUTE)
    window.dispatchEvent(new Event('focus'))
    setOnline(true)
    await wait(MINUTE)
    expect(synced()).toEqual(['a', 'b'])
  })

  it('does nothing in a tab that is not the writer', async () => {
    state.writer = false
    renderHook(() => useAutoSync())
    await wait(10 * MINUTE)
    expect(synced()).toEqual([])
  })

  it('pauses in a hidden browser tab and catches up when it is shown', async () => {
    renderHook(() => useAutoSync())
    setHidden(true)
    await wait(20 * MINUTE)
    expect(synced()).toEqual([])
    setHidden(false)
    await wait(0)
    expect(synced()).toEqual(['a', 'b'])
  })

  it('keeps syncing while the desktop window is hidden in the tray', async () => {
    state.isDesktop = true
    renderHook(() => useAutoSync())
    setHidden(true)
    await wait(5 * MINUTE)
    expect(synced()).toEqual(['a', 'b'])
  })

  it('syncs on focus at most once a minute', async () => {
    renderHook(() => useAutoSync())
    const focus = async () => {
      window.dispatchEvent(new Event('focus'))
      await wait(0)
    }
    await focus()
    expect(synced()).toEqual([])
    await wait(MINUTE)
    await focus()
    await focus()
    expect(synced()).toEqual(['a', 'b'])
  })

  it('waits for the network, then syncs once however often it returns', async () => {
    renderHook(() => useAutoSync())
    setOnline(false)
    await wait(5 * MINUTE)
    expect(synced()).toEqual([])
    setOnline(true)
    await wait(0)
    expect(synced()).toEqual(['a', 'b'])
    setOnline(false)
    setOnline(true)
    setOnline(false)
    setOnline(true)
    await wait(MINUTE - 1)
    expect(synced()).toEqual(['a', 'b'])
    await wait(1)
    expect(synced()).toEqual(['a', 'b', 'a', 'b'])
  })

  it('never overlaps a slow sync', async () => {
    let finish = () => {}
    state.syncAccount.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    renderHook(() => useAutoSync())
    await wait(15 * MINUTE)
    expect(synced()).toEqual(['a'])
    finish()
    await wait(0)
    expect(synced()).toEqual(['a', 'b'])
  })

  it('carries on after a failure but leaves a refused account alone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.syncAccount.mockRejectedValueOnce(new Error('Failed to fetch'))
    renderHook(() => useAutoSync())
    await wait(5 * MINUTE)
    expect(synced()).toEqual(['a', 'b'])
    state.rejected.add('a')
    await wait(5 * MINUTE)
    expect(synced()).toEqual(['a', 'b', 'b'])
  })

  it('stops when the app closes', async () => {
    const { unmount } = renderHook(() => useAutoSync())
    unmount()
    await wait(10 * MINUTE)
    window.dispatchEvent(new Event('focus'))
    expect(synced()).toEqual([])
  })
})
