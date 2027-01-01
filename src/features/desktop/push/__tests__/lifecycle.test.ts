/**
 * Registrations whose removal or answer is slow, lost or refused, and resets
 * that overtake them. Asserts on what the server holds, what was sent and what
 * a restart would find, never on how a registration is stored.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CalDAVAccount, CalDAVCalendar } from '@/features/caldav/types'
import { resetPush, usePushControl } from '../control'
import type { PushConfig, PushRecord } from '../store'
import { reconcile, startManager } from '../subscription'
import { ns, props } from './sender'

const state = vi.hoisted(() => ({
  writer: true,
  accounts: [] as CalDAVAccount[],
  calendars: [] as CalDAVCalendar[],
  revision: 'r1',
  receiver: undefined as Promise<void> | undefined,
}))
const disk = vi.hoisted(() => ({
  config: { origin: '', accounts: [] } as PushConfig,
  records: new Map<string, PushRecord>(),
}))
const copy = (record: PushRecord): PushRecord => ({
  ...record,
  scope: { ...record.scope },
  registrations: structuredClone(record.registrations),
})
vi.mock('../store', () => ({
  loadConfig: async () => ({ ...disk.config, accounts: [...disk.config.accounts] }),
  saveConfig: async (config: PushConfig) => {
    disk.config = { ...config, accounts: [...config.accounts] }
  },
  loadRecords: async () => [...disk.records.values()].map(copy),
  saveRecord: async (record: PushRecord) => void disk.records.set(record.id, copy(record)),
  deleteRecord: async (id: string) => void disk.records.delete(id),
  wipePushStorage: async () => {
    disk.config = { origin: '', accounts: [] }
    disk.records.clear()
  },
}))
vi.mock('../encryption', async (original) => {
  const actual = await original<typeof import('../encryption')>()
  return {
    ...actual,
    createReceiver: async () => {
      await state.receiver
      return actual.createReceiver()
    },
  }
})
vi.mock('../../tauri', () => ({ isDesktop: true, invoke: async () => true }))
vi.mock('../stream', () => ({
  listen: (endpoint: string, signal: AbortSignal, receive: (data: string) => void) =>
    new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => resolve(), { once: true })
      receive(JSON.stringify({ event: 'open', topic: new URL(endpoint).pathname.slice(1) }))
    }),
}))
vi.mock('@/features/caldav/hooks/syncAccess', () => ({ hasSyncAccess: () => state.writer }))
vi.mock('@/features/caldav/hooks/useCalDAV', () => ({ currentAccountSync: () => undefined }))
vi.mock('@/features/caldav/client/credentials', () => ({
  getCredentialById: async (id: string) => ({
    id,
    username: 'user',
    password: 'synthetic-' + state.revision,
    serverUrl: 'https://dav.invalid/dav/',
  }),
  credentialRevision: async () => state.revision,
}))
vi.mock('@/features/caldav/sync/accountStorage', () => ({
  getAccountById: (id: string) => state.accounts.find((a) => a.id === id),
  getAllCalendars: () => state.calendars,
  getCalendarsByAccountId: () => state.calendars,
}))
vi.mock('@/lib/tabSession', () => ({
  isWriter: () => state.writer,
  trackTabWork: (p: Promise<unknown>) => p,
}))
vi.mock('@/store/configStore', () => ({
  useConfigStore: { getState: () => ({ configLoaded: true, runtimeConfigFailed: false }) },
}))

const origin = 'https://notify.invalid'
const MINUTE = 60000
const HOUR = 60 * MINUTE
const calendar = (name: string): CalDAVCalendar => ({
  accountId: 'a',
  url: `https://dav.invalid/dav/${name}/`,
  id: name,
  name,
  color: '',
  ctag: null,
  syncToken: null,
  isVisible: true,
  isDefault: false,
})

/** What the server holds. */
const live = new Set<string>()
let created = 0
/** `null` leaves the header out. */
let expires: () => string | null
const inAnHour = () => new Date(Date.now() + HOUR).toUTCString()
async function dav(url: string, { method }: RequestInit): Promise<Response> {
  const { origin: host, pathname } = new URL(url)
  if (method === 'OPTIONS') return new Response(null, { headers: { DAV: '1, webdav-push' } })
  if (method === 'PROPFIND')
    return new Response(
      props.replace('/dav/work/', pathname).replace('>events<', `>${host}${pathname}<`),
      { status: 207 }
    )
  if (method === 'POST') {
    const location = `/push_subscription/${++created}`
    live.add(host + location)
    const end = expires()
    return new Response(null, {
      status: 201,
      headers: { Location: location, ...(end && { Expires: end }) },
    })
  }
  return new Response(null, { status: live.delete(url) ? 204 : 404 })
}
type Handler = typeof dav
const only =
  (method: string, handler: Handler): Handler =>
  (url, init) =>
    init.method === method ? handler(url, init) : dav(url, init)
/** The server removes it, but the answer never arrives. */
const loseRemovals = only('DELETE', async (url, init) => {
  await dav(url, init)
  throw new TypeError('connection lost')
})
const refuseRemovals = only('DELETE', async () => new Response(null, { status: 503 }))
/** Let go after each test too: the manager's queue outlives a failed one. */
const held: (() => void)[] = []
function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  held.push(open)
  return { open, opened }
}
/** The server acts at once; the answer waits for the returned function. */
function hold(method: string, handler: Handler = dav) {
  const { open, opened } = gate()
  requests.mockImplementation(
    only(method, async (url, init) => {
      const response = await handler(url, init)
      await opened
      return response
    })
  )
  return open
}

const requests = vi.fn(dav)
const order = () => requests.mock.calls.map(([, init]) => init.method)
const sent = (method: string) => requests.mock.calls.filter(([, init]) => init.method === method)
const saved = () =>
  new Set(
    JSON.stringify([...disk.records.values()].map((r) => r.registrations)).match(
      /push_subscription\/\d+/g
    ) ?? []
  )
const status = () => usePushControl.getState().accounts.a
const unresolved = () => usePushControl.getState().unresolved
const handlers = () => usePushControl.getState().handlers!
const enable = (...accounts: string[]) => handlers().configure(() => ({ origin, accounts }))
const settle = (ms = 1000) => vi.advanceTimersByTimeAsync(ms)
const listening = (count = 1) =>
  vi.waitFor(() => expect(status()).toMatchObject({ state: 'listening', live: count }))
const select = (...names: string[]) => {
  state.calendars = names.map(calendar)
  reconcile()
}
const empty = { config: { origin: '', accounts: [] }, records: new Map() }

let dispose: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  requests.mockReset().mockImplementation(dav)
  vi.stubGlobal('fetch', requests)
  Object.assign(state, { writer: true, revision: 'r1', receiver: undefined })
  state.accounts = [
    {
      id: 'a',
      credentialId: 'c',
      username: 'user',
      serverUrl: 'https://dav.invalid/dav/',
      protocol: 'caldav',
      proxyUrl: null,
      createdAt: '',
      name: 'a',
      lastSyncAt: null,
      calendarUserAddress: null,
    },
  ]
  state.calendars = [calendar('work')]
  disk.config = { origin: '', accounts: [] }
  disk.records.clear()
  live.clear()
  created = 0
  expires = inAnHour
  usePushControl.setState({ accounts: {}, unresolved: [], storageFailed: false })
  dispose = startManager(async () => {})
})
afterEach(async () => {
  for (const release of held.splice(0)) release()
  dispose()
  await settle()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function restart() {
  dispose()
  await settle()
  dispose = startManager(async () => {})
}

/* 1. Reset */

it.each([
  ['a removal that fails late', 'DELETE'],
  ['a registration that is answered late', 'POST'],
])('a reset is final despite %s', async (_, method) => {
  let release: () => void
  if (method === 'DELETE') {
    await enable('a')
    await listening()
    release = hold('DELETE', refuseRemovals)
  } else {
    release = hold('POST')
    void enable('a')
    await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  }
  const reset = resetPush()
  await settle(21000)
  await reset
  expect(disk).toMatchObject(empty)
  release()
  await settle(5000)
  expect(disk).toMatchObject(empty)
  expect(usePushControl.getState()).toMatchObject({
    config: empty.config,
    unresolved: [],
    storageFailed: false,
  })
  // A registration that arrived after the reset is not left behind either.
  if (method === 'POST') expect(live.size).toBe(0)
})

it('a reset stops an opt-in that is still creating its keys', async () => {
  const { open: ready, opened } = gate()
  state.receiver = opened
  const on = enable('a').catch(() => {})
  await settle()
  const reset = resetPush()
  await settle(21000)
  await reset
  ready()
  await on
  await settle(5000)
  expect(disk).toMatchObject(empty)
  expect(requests).not.toHaveBeenCalled()
  await enable('a')
  await listening()
})

it('push works after a reset while older work still hangs, and is not disturbed by it', async () => {
  await enable('a')
  await listening()
  const release = hold('DELETE')
  const reset = resetPush()
  await settle(21000)
  await reset
  requests.mockImplementation(dav)
  void enable('a')
  await listening()
  await settle(5000)
  const before = structuredClone([...saved()])
  release()
  await settle(5000)
  expect([...saved()]).toEqual(before)
  expect(disk.records.size).toBe(1)
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
})

/* 2. One lifetime per address */

it('keeps renewals, removals and saved addresses bounded while removals fail', async () => {
  requests.mockImplementation(refuseRemovals)
  await enable('a')
  await listening()
  let most = 0
  for (let minute = 0; minute < 8 * 60; minute++) {
    await settle(MINUTE)
    most = Math.max(most, saved().size)
    expect(status()).toMatchObject({ state: 'listening', live: 1 })
  }
  expect(sent('POST').length).toBeLessThanOrEqual(11)
  expect(most).toBeLessThanOrEqual(2)
  const perAddress = new Map<string, number>()
  for (const [url] of sent('DELETE')) perAddress.set(url, (perAddress.get(url) ?? 0) + 1)
  expect(Math.max(...perAddress.values())).toBeLessThanOrEqual(5)
})

it('reports a replaced registration until its own expiry, not that of its successor', async () => {
  requests.mockImplementation(refuseRemovals)
  await enable('a')
  await listening()
  const end = Date.now() + HOUR
  await settle(49 * MINUTE)
  expect(sent('POST')).toHaveLength(2)
  expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }])
  expect(unresolved()[0].until).toBeLessThanOrEqual(end)
  await settle(15 * MINUTE)
  expect(unresolved()).toEqual([])
  expect([...saved()]).toEqual(['push_subscription/2'])
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
})

it('never counts a registration without a confirmed expiry as live', async () => {
  expires = () => null
  requests.mockImplementation(refuseRemovals)
  await enable('a')
  await vi.waitFor(() => expect(status()).toMatchObject({ state: 'failed', issue: 'rejected' }))
  for (let minute = 0; minute < 8 * 60; minute++) {
    await settle(MINUTE)
    expect(status()).toMatchObject({ live: 0 })
    expect(saved().size).toBeLessThanOrEqual(1)
  }
  expect(sent('POST').length).toBeLessThanOrEqual(9)
  expect(sent('DELETE').length).toBeLessThanOrEqual(9 * 7)
})

it('lists an address that could not be removed and was never used', async () => {
  expires = () => null
  requests.mockImplementation(refuseRemovals)
  await enable('a')
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }]))
  expect(unresolved()[0].until).toBeLessThanOrEqual(Date.now() + HOUR)
})

it('keeps a confirmed registration when its renewal is not confirmed, until it ends', async () => {
  await enable('a')
  await listening()
  expires = () => null
  await settle(50 * MINUTE)
  expect(status()).toMatchObject({ live: 1, issue: 'rejected' })
  expect(live).toContain('https://dav.invalid/push_subscription/1')
  await settle(12 * MINUTE)
  expect(status()).toMatchObject({ state: 'failed', live: 0 })
  await settle(7 * HOUR)
  expect(sent('POST').length).toBeLessThanOrEqual(16)
  expires = inAnHour
  await settle(HOUR + MINUTE)
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
})

it('remembers a lifetime longer than requested without relying on it', async () => {
  const end = new Date(Date.now() + 24 * HOUR)
  expires = () => end.toUTCString()
  requests.mockImplementation(refuseRemovals)
  await enable('a')
  await settle(3 * HOUR)
  expect(status()).toMatchObject({ live: 0 })
  expect(unresolved()).toMatchObject([{ count: 1, until: end.getTime() }])
  expect(sent('POST')).toHaveLength(1)
  expect(sent('DELETE').length).toBeLessThanOrEqual(10)
})

/* 3. Removals without an answer */

it.each([false, true])(
  'registers anew after a removal whose answer was lost (restart: %s)',
  async (again) => {
    await enable('a')
    await listening()
    requests.mockImplementation(loseRemovals)
    await enable()
    expect(live.size).toBe(0)
    if (again) await restart()
    requests.mockImplementation(dav)
    await enable('a')
    await listening()
    expect([...live]).toEqual(['https://dav.invalid/push_subscription/2'])
    expect(sent('POST')).toHaveLength(2)
    // Settled first, so a late removal cannot hit the new registration.
    expect(order().lastIndexOf('DELETE')).toBeLessThan(order().lastIndexOf('POST'))
    expect(unresolved()).toEqual([])
    expect([...saved()]).toEqual(['push_subscription/2'])
  }
)

it('does not claim to be on, or register, while a removal is in doubt', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(loseRemovals)
  await enable()
  await enable('a')
  await settle(5000)
  expect(status()).toMatchObject({ state: 'failed', live: 0, issue: 'uncertain' })
  expect(sent('POST')).toHaveLength(1)
  requests.mockImplementation(dav)
  await settle(5 * MINUTE)
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
  expect(sent('POST')).toHaveLength(2)
  expect(live.size).toBe(1)
})

it('only settles a doubtful removal with the credentials that registered it', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(loseRemovals)
  await enable()
  const removals = sent('DELETE').length
  requests.mockImplementation(dav)
  state.revision = 'r2'
  await enable('a')
  await listening()
  expect(sent('DELETE')).toHaveLength(removals)
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/2'])
  expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }])
})

it('keeps an address that the server hands out again', async () => {
  requests.mockImplementation(
    only('POST', async (url, init) => {
      created = 0
      return dav(url, init)
    })
  )
  await enable('a')
  await listening()
  await settle(3 * HOUR)
  expect(sent('DELETE')).toEqual([])
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
  expect(live.size).toBe(1)
})

it('registers a calendar again after its removal went unanswered', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  requests.mockImplementation(loseRemovals)
  select('work')
  await vi.waitFor(() => expect(live.size).toBe(1))
  await settle()
  requests.mockImplementation(dav)
  select('work', 'tasks')
  await vi.waitFor(() => expect(live.size).toBe(2))
  await listening(2)
  expect(sent('POST')).toHaveLength(3)
})

/* 4. Try again */

it('retries a deselected calendar of an active account once, without registering', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  requests.mockImplementation(refuseRemovals)
  select('work')
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }]))
  requests.mockReset().mockImplementation(dav)
  await Promise.all([handlers().retry(), handlers().retry()])
  expect(order()).toEqual(['DELETE'])
  expect(unresolved()).toEqual([])
  expect(live.size).toBe(1)
  expect(saved().size).toBe(1)
  expect(status()).toMatchObject({ state: 'listening', live: 1 })
})

it('a retry waits for a registration in progress instead of repeating it', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(refuseRemovals)
  select('tasks')
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }]))
  await listening()
  requests.mockReset()
  const { open: release, opened } = gate()
  let refuse = true
  requests.mockImplementation(async (url, init) => {
    if (init.method === 'DELETE' && refuse) return refuseRemovals(url, init)
    const response = await dav(url, init)
    if (init.method === 'POST') await opened
    return response
  })
  select('tasks', 'other')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  refuse = false
  requests.mockClear()
  const retry = handlers().retry()
  await settle()
  expect(sent('DELETE')).toEqual([])
  release()
  await settle()
  await retry
  expect(order()).toEqual(['DELETE'])
  expect(live.size).toBe(2)
  expect(unresolved()).toEqual([])
})

it('a tab that does not edit sends nothing on retry', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  requests.mockImplementation(refuseRemovals)
  select('work')
  await vi.waitFor(() => expect(unresolved()).toHaveLength(1))
  requests.mockClear()
  state.writer = false
  await handlers().retry()
  await settle()
  expect(requests).not.toHaveBeenCalled()
})

it('replaces registrations saved by an earlier version instead of trusting them', async () => {
  await enable('a')
  await listening()
  dispose()
  await settle()
  for (const record of disk.records.values())
    record.registrations = [
      {
        collection: calendar('work').url,
        topic: ns,
        locations: ['https://dav.invalid/push_subscription/1'],
        expires: Date.now() + HOUR,
        renew: Date.now() + HOUR,
      },
    ] as unknown as PushRecord['registrations']
  dispose = startManager(async () => {})
  await vi.waitFor(() => expect([...live]).toEqual(['https://dav.invalid/push_subscription/2']))
  await listening()
})
