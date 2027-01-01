import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CalDAVProvider } from '@/features/caldav/hooks/CalDAVProvider'
import { useCalDAV } from '@/features/caldav/hooks/useCalDAV'
import { useConfigStore } from '@/store/configStore'
import { useSettingsStore } from '@/store/settingsStore'
import { serializeSettings } from '@/lib/settingsSync'
import { PushSettings } from '../PushSettings'
import { usePushControl } from '../control'
import {
  loadConfig,
  loadRecords,
  saveConfig,
  wipePushStorage,
  type PushConfig,
  type PushRecord,
} from '../store'
import { encrypt, ns, props } from './sender'

const fake = vi.hoisted(() => ({
  desktop: true,
  writer: true,
  invoke: vi.fn(),
  fetchCalendars: vi.fn(),
  fetchEvents: vi.fn(),
  credential: vi.fn(),
  backend: vi.fn(),
}))
vi.mock('../../tauri', () => ({
  get isDesktop() {
    return fake.desktop
  },
  invoke: fake.invoke,
}))
vi.mock('@/lib/tabSession', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tabSession')>()),
  isWriter: () => fake.writer,
}))
vi.mock('@/features/caldav/client/credentials', () => ({
  getCredentialById: fake.credential,
  credentialRevision: async () => 'r1',
  deleteCredential: vi.fn(),
}))
// The real database needs a browser: see e2e/push-storage.spec.ts.
vi.mock('../store', () => {
  let config: PushConfig = { origin: '', accounts: [] }
  const records = new Map<string, PushRecord>()
  const copy = (record: PushRecord): PushRecord => ({
    ...record,
    registrations: record.registrations.map((r) => ({ ...r, locations: [...r.locations] })),
  })
  return {
    loadConfig: async () => ({ ...config }),
    saveConfig: async (next: PushConfig) => void (config = { ...next }),
    loadRecords: async () => [...records.values()].map(copy),
    saveRecord: async (record: PushRecord) => void records.set(record.id, copy(record)),
    deleteRecord: async (id: string) => void records.delete(id),
    wipePushStorage: async () => {
      config = { origin: '', accounts: [] }
      records.clear()
    },
  }
})
vi.mock('@/features/caldav/client/createBackend', () => ({ createCalendarBackend: fake.backend }))

const account = {
  id: 'a',
  name: 'Test',
  credentialId: 'c',
  username: 'test',
  serverUrl: 'https://dav.invalid/dav/',
  proxyUrl: null,
  calendarUserAddress: null,
}
const calendar = {
  id: 'work',
  accountId: 'a',
  name: 'Work',
  url: account.serverUrl + 'work/',
  color: '#333333',
  isVisible: true,
  isDefault: true,
  syncToken: null,
  ctag: null,
}
const origin = 'https://notify.invalid'
let emit: () => void
let registration: string
let closed: () => void
const methods: string[] = []
const stored = new Map<string, string>()
function Controls() {
  const api = useCalDAV()
  return (
    <>
      <PushSettings />
      <button onClick={() => void api.removeAccount('a')}>Remove account</button>
    </>
  )
}
const view = (display = false) => (
  <CalDAVProvider display={display}>
    <Controls />
  </CalDAVProvider>
)

beforeEach(() => {
  vi.clearAllMocks()
  stored.clear()
  vi.mocked(localStorage.getItem).mockImplementation((key) => stored.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    stored.set(key, value)
  })
  methods.length = 0
  fake.desktop = fake.writer = true
  usePushControl.setState({
    supported: undefined,
    accounts: {},
    unresolved: [],
    storageFailed: false,
  })
  useConfigStore.setState({
    configLoaded: true,
    isUnlocked: true,
    runtimeConfigFailed: false,
    hasPreconfiguredAccounts: false,
  })
  useSettingsStore.setState({ contactsEnabled: true, desktopRefreshMinutes: 0 })
  localStorage.setItem(
    'calino_caldav_accounts',
    JSON.stringify([account, { ...account, id: 'other', name: 'Other', credentialId: 'second' }])
  )
  localStorage.setItem('calino_caldav_calendars', JSON.stringify([calendar]))
  fake.credential.mockResolvedValue({ ...account, id: 'c', password: 'synthetic' })
  fake.fetchCalendars.mockResolvedValue([calendar])
  fake.fetchEvents.mockResolvedValue([])
  fake.backend.mockResolvedValue({
    fetchCalendars: fake.fetchCalendars,
    fetchEvents: fake.fetchEvents,
    discoverSettingsCalendar: async () => null,
  })
  // Only its presence is checked: the store itself is mocked.
  vi.stubGlobal('indexedDB', {})
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (new URL(url).origin !== 'https://dav.invalid') throw new Error('Unexpected origin')
    methods.push(init.method!)
    switch (init.method) {
      case 'OPTIONS':
        return new Response(null, { headers: { DAV: 'webdav-push' } })
      case 'PROPFIND':
        return new Response(props, { status: 207 })
      case 'POST':
        registration = String(init.body)
        return new Response(null, {
          status: 201,
          headers: {
            Location: '/push_subscription/test',
            Expires: new Date(Date.now() + 300000).toUTCString(),
          },
        })
      case 'DELETE':
        return new Response(null, { status: 204 })
      default:
        throw new Error('Unexpected DAV method')
    }
  })
  class Channel {
    send: (data: string) => void
    constructor(send: (data: string) => void) {
      this.send = send
    }
  }
  vi.stubGlobal('__TAURI__', { core: { Channel } })
  fake.invoke.mockImplementation(
    async (cmd: string, args: { events: Channel; endpoint: string }) => {
      if (cmd === 'push_available') return true
      if (cmd === 'stop_ntfy') return closed()
      if (cmd !== 'ntfy_stream') throw new Error('Unexpected command')
      const topic = new URL(args.endpoint).pathname.slice(1)
      args.events.send(JSON.stringify({ event: 'open', topic }))
      const send = args.events.send
      emit = () =>
        send(
          JSON.stringify({
            event: 'message',
            topic,
            encoding: 'base64',
            message: encrypt(
              `<push-message xmlns="${ns}"><topic>events</topic><content-update/></push-message>`,
              registration
            ),
          })
        )
      return new Promise<void>((resolve) => {
        closed = resolve
      })
    }
  )
})
afterEach(async () => {
  cleanup()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  await wipePushStorage()
  vi.unstubAllGlobals()
  localStorage.clear()
})
const on = 'On for 1 of 1 calendars.'
const count = (method: string) => methods.filter((m) => m === method).length
async function enable() {
  const box = await screen.findByRole('checkbox', { name: 'Push updates for Test' })
  expect(box).not.toBeChecked()
  expect(box).toBeDisabled()
  const input = screen.getByRole('textbox', { name: 'ntfy server' })
  for (const value of ['http://notify.invalid', 'https://dav.invalid', origin + '/secret']) {
    fireEvent.change(input, { target: { value } })
    expect(box).toBeDisabled()
  }
  fireEvent.change(input, { target: { value: origin } })
  expect(methods).toEqual([])
  fireEvent.click(box)
  await screen.findByText(on)
  expect(box).toBeChecked()
  expect(input).toBeDisabled()
  expect(methods).toEqual(['OPTIONS', 'PROPFIND', 'POST'])
  return box
}

it('opts in once and delivers encrypted hints to the normal account sync, including one trailing read', async () => {
  render(view())
  const box = await enable()
  expect(JSON.stringify([...stored]) + serializeSettings()).not.toContain(origin)
  expect(JSON.stringify([...stored]) + serializeSettings()).not.toContain('auth-secret')
  await waitFor(() => expect(fake.fetchEvents).toHaveBeenCalledTimes(1), { timeout: 3000 })
  expect(fake.fetchCalendars).toHaveBeenCalledTimes(1)
  fake.fetchCalendars.mockClear()
  fake.fetchEvents.mockClear()
  let finish!: () => void
  fake.fetchCalendars.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([calendar])
      })
  )
  emit()
  await waitFor(() => expect(fake.fetchCalendars).toHaveBeenCalledTimes(1), { timeout: 3000 })
  emit()
  emit()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900))
    finish()
  })
  await waitFor(() => expect(fake.fetchEvents).toHaveBeenCalledTimes(2), { timeout: 3500 })
  expect(fake.fetchCalendars).toHaveBeenCalledTimes(2)
  expect(fake.credential.mock.calls.every(([id]) => id === 'c')).toBe(true)
  expect(fake.fetchEvents.mock.calls.every(([url]) => url === calendar.url)).toBe(true)
  const stale = emit
  fireEvent.click(box)
  await waitFor(() => expect(screen.getByRole('textbox')).toBeEnabled())
  expect(box).not.toBeChecked()
  expect(methods.at(-1)).toBe('DELETE')
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'https://replacement.invalid' },
  })
  fireEvent.click(box)
  await screen.findByText(on)
  await waitFor(() => expect(fake.fetchCalendars).toHaveBeenCalledTimes(3), { timeout: 3000 })
  stale()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900))
  })
  expect(fake.fetchCalendars).toHaveBeenCalledTimes(3)
}, 10000)

it.each(['lock', 'remove', 'handover', 'unmount'] as const)('tears down on %s', async (action) => {
  // Locking only ends access to a profile that has something to unlock.
  useConfigStore.setState({ hasPreconfiguredAccounts: action === 'lock' })
  const app = render(view())
  await enable()
  await act(async () => {
    if (action === 'lock') await useConfigStore.getState().lock()
    if (action === 'remove') fireEvent.click(screen.getByText('Remove account'))
    if (action === 'handover') {
      fake.writer = false
      app.rerender(view())
    }
    if (action === 'unmount') app.unmount()
  })
  await waitFor(() => expect(usePushControl.getState().accounts).toEqual({}))
  await waitFor(() => expect(count('DELETE')).toBe(action === 'remove' ? 1 : 0))
  expect(fake.invoke.mock.calls.filter(([cmd]) => cmd === 'stop_ntfy')).toHaveLength(1)
  if (action === 'remove')
    await waitFor(async () => {
      expect(await loadRecords()).toEqual([])
      expect((await loadConfig()).accounts).toEqual([])
    })
  else expect((await loadConfig()).accounts).toEqual(['a'])
})

it('comes back after a restart without registering again', async () => {
  const app = render(view())
  await enable()
  app.unmount()
  methods.length = 0
  render(view())
  await screen.findByText(on)
  expect(screen.getByRole('checkbox')).toBeChecked()
  expect(screen.getByRole('textbox')).toHaveValue(origin)
  expect(methods).toEqual([])
})

it.each(['mini', 'display', 'reader', 'insecure'])('does not subscribe for %s', async (mode) => {
  await saveConfig({ origin, accounts: ['a'] })
  if (mode === 'mini') fake.invoke.mockResolvedValue(false)
  if (mode === 'reader') fake.writer = false
  if (mode === 'insecure') {
    fake.desktop = false
    vi.stubGlobal('isSecureContext', false)
  }
  render(view(mode === 'display'))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })
  if (mode === 'mini' || mode === 'insecure') expect(screen.queryByRole('checkbox')).toBeNull()
  expect(methods).toEqual([])
  expect(fake.credential).not.toHaveBeenCalled()
  expect(fake.invoke.mock.calls.every(([cmd]) => cmd !== 'ntfy_stream')).toBe(true)
})

it('offers push in a secure browser tab, switched off', async () => {
  fake.desktop = false
  vi.stubGlobal('isSecureContext', true)
  render(view())
  expect(await screen.findByRole('checkbox')).not.toBeChecked()
  expect(methods).toEqual([])
})

it('blocks replacement until removal finishes, then names what is left and can retry', async () => {
  render(view())
  const box = await enable()
  let finish!: () => void
  const working = globalThis.fetch
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise<Response>((resolve) => {
        finish = () => resolve(new Response(null, { status: 503 }))
      })
  )
  fireEvent.click(box)
  expect(box).toBeDisabled()
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  expect(screen.getByRole('textbox')).toBeDisabled()
  finish()
  await screen.findByText(/^Test: 1 registrations not removed from the server\. They expire by /)
  expect(box).not.toBeChecked()
  expect(screen.getByRole('textbox')).toBeEnabled()
  vi.stubGlobal('fetch', working)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText(/not removed from the server/)).toBeNull())
  expect(count('DELETE')).toBe(1)
})

it('rejects hints after account identity changes, even before React re-renders', async () => {
  render(view())
  await enable()
  localStorage.setItem(
    'calino_caldav_accounts',
    JSON.stringify([{ ...account, serverUrl: 'https://replacement.invalid/' }])
  )
  emit()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900))
  })
  expect(fake.backend).not.toHaveBeenCalled()
})
