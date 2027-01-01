import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Capacitor } from '@capacitor/core'
import App from '../App'
import { useConfigStore } from '@/store/configStore'

const platform = vi.hoisted(() => ({ isDesktop: false, invoke: undefined, writer: true }))
vi.mock('@/features/desktop/tauri', () => platform)
vi.mock('@/hooks/useTabWriter', () => ({ useTabWriter: () => platform.writer }))

vi.mock('@/hooks/useNativeKeyboard', () => ({ useNativeKeyboard: () => {} }))
vi.mock('@capacitor/status-bar', () => ({
  StatusBar: { setStyle: async () => {} },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}))

// Count live effects, so duplicate schedulers can't hide behind reminder deduplication.
let starts = 0
const active = { notifications: 0, mirror: 0 }
function useTrack(name: keyof typeof active): void {
  useEffect(() => {
    if (name === 'notifications') starts++
    active[name]++
    return () => {
      active[name]--
    }
  }, [name])
}
vi.mock('@/hooks/useNotifications', () => ({ useNotifications: () => useTrack('notifications') }))
vi.mock('@/hooks/useCalendarMirror', () => ({ useCalendarMirror: () => useTrack('mirror') }))

beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }))
  useConfigStore.setState({
    configLoaded: true,
    hasPreconfiguredAccounts: false,
    loadConfigFile: async () => {},
  })
  starts = 0
  platform.writer = true
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function navigate(path: string): void {
  history.pushState({}, '', path)
  fireEvent(window, new PopStateEvent('popstate'))
}

it.each(['web', 'android', 'desktop'])(
  'owns reminders on the correct %s routes',
  async (target) => {
    platform.isDesktop = target === 'desktop'
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(target === 'android')
    history.replaceState({}, '', '/month')
    render(<App />)
    const calendar = { notifications: 1, mirror: platform.isDesktop ? 0 : 1 }
    await waitFor(() => expect(active).toEqual(calendar), { timeout: 10000 })
    navigate('/settings')
    await waitFor(
      () => expect(document.querySelector('[data-component="settings-page"]')).toBeTruthy(),
      { timeout: 10000 }
    )
    expect(active).toEqual({ notifications: platform.isDesktop ? 1 : 0, mirror: 0 })
    navigate('/month')
    await waitFor(() => expect(document.querySelector('.app')).toBeTruthy(), { timeout: 10000 })
    await waitFor(() => expect(active).toEqual(calendar), { timeout: 10000 })
    expect(starts).toBe(platform.isDesktop ? 1 : 2)
  },
  40000
)

it.each(['reader', 'locked', 'setup', 'display'])(
  'never starts desktop reminders for %s',
  async (gate) => {
    platform.isDesktop = true
    platform.writer = gate !== 'reader'
    if (gate === 'locked')
      useConfigStore.setState({ hasPreconfiguredAccounts: true, isUnlocked: false })
    history.replaceState(
      {},
      '',
      gate === 'setup' ? '/setup' : gate === 'display' ? '/agenda?display=true' : '/month'
    )
    render(<App />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await vi.dynamicImportSettled()
    })
    expect(starts).toBe(0)
  }
)
