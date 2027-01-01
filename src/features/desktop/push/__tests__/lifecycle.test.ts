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
  saveFails: false,
  /** Runs while a password is being read, before it is handed over. */
  lookup: undefined as (() => Promise<void> | undefined) | undefined,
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
  saveRecord: async (record: PushRecord) => {
    if (state.saveFails) throw new Error('secret quota detail')
    disk.records.set(record.id, copy(record))
  },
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
  getCredentialById: async (id: string) => {
    const password = 'synthetic-' + state.revision
    await state.lookup?.()
    return { id, username: 'user', password, serverUrl: 'https://dav.invalid/dav/' }
  },
  storedRevision: () => state.revision,
  pushCredentialRevision: async () => state.revision,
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
const leases = new Map<string, number>()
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
    const address = host + location
    const until = end ? Date.parse(end) : Date.now() + HOUR
    leases.set(address, until)
    setTimeout(() => {
      if (leases.get(address) === until) live.delete(address)
    }, until - Date.now())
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
const refuseRemovals = only('DELETE', async () => new Response(null, { status: 409 }))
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

/** Holds the nth password lookup from now on until the returned function is called. */
function holdLookup(nth = 1) {
  const { open, opened } = gate()
  let count = 0
  state.lookup = () => (++count === nth ? opened : undefined)
  return { release: open, reached: () => vi.waitFor(() => expect(count).toBe(nth)) }
}

const requests = vi.fn(dav)
/** Addresses deleted while a restart would still have counted them as registered. */
const unsafe: string[] = []
const network: Handler = (url, init) => {
  const active = [...disk.records.values()].flatMap((r) => r.registrations.map((x) => x.active))
  if (init.method === 'DELETE' && active.includes(url)) unsafe.push(url)
  return requests(url, init)
}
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

// In-memory reset deadlines survive a manager restart within a test.
let day = 0
let dispose: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(Date.UTC(2026, 11, ++day)))
  requests.mockReset().mockImplementation(dav)
  vi.stubGlobal('fetch', network)
  unsafe.length = 0
  Object.assign(state, {
    writer: true,
    revision: 'r1',
    receiver: undefined,
    saveFails: false,
    lookup: undefined,
  })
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
  expect(unsafe).toEqual([])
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
  if (method === 'POST') {
    expect(sent('DELETE')).toEqual([])
    expect(live.size).toBe(1)
  }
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
  await settle(5000)
  expect(sent('POST')).toHaveLength(1)
  await settle(HOUR + 2 * MINUTE)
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
    await settle()
    expect(sent('POST')).toHaveLength(1)
    await settle(HOUR + 2 * MINUTE)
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
  expect(sent('POST')).toHaveLength(1)
  await settle(HOUR)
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
  await settle()
  expect(sent('POST')).toHaveLength(1)
  expect(unresolved()).toMatchObject([{ accountId: 'a', count: 1 }])
  await settle(HOUR + 2 * MINUTE)
  await listening()
  expect(sent('DELETE')).toHaveLength(removals)
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/2'])
  expect(unresolved()).toEqual([])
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
  await settle()
  expect(sent('POST')).toHaveLength(2)
  await settle(HOUR + 2 * MINUTE)
  await vi.waitFor(() => expect(live.size).toBe(2))
  await listening(2)
  expect(sent('POST')).toHaveLength(4)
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

/* 5. Nothing is sent once its reason is gone, however long the password took */

it.each([
  ['OPTIONS', 1],
  ['PROPFIND', 2],
  ['POST', 3],
])('a reset stops a %s that is still reading the password', async (method, nth) => {
  // Were it sent, nobody would learn the address of what it creates.
  requests.mockImplementation(
    only('POST', async (url, init) => {
      await dav(url, init)
      throw new TypeError('lost reply')
    })
  )
  const { release, reached } = holdLookup(nth)
  await enable('a')
  await reached()
  expect(sent(method)).toHaveLength(0)
  const reset = resetPush()
  await settle(20100)
  await reset
  expect(disk).toMatchObject(empty)
  requests.mockClear()
  release()
  await settle(2 * HOUR)
  expect(requests).not.toHaveBeenCalled()
  expect(live.size).toBe(0)
  expect(disk).toMatchObject(empty)
})

it.each(['off', 'handover', 'account edit', 'new password'])(
  'does not register after: %s, while the password was being read',
  async (change) => {
    const { release, reached } = holdLookup(3)
    await enable('a')
    await reached()
    let done: Promise<unknown> = Promise.resolve()
    const { username } = state.accounts[0]
    if (change === 'off') done = enable()
    if (change === 'handover') {
      state.writer = false
      handlers().stop()
    }
    if (change === 'account edit') state.accounts[0].username = 'other'
    if (change === 'new password') state.revision = 'r2'
    await settle()
    release()
    await settle()
    await done
    expect(sent('POST')).toEqual([])
    // Back to normal, it registers exactly once.
    state.accounts[0].username = username
    state.writer = true
    await restart()
    if (change === 'off') await enable('a')
    await settle(HOUR + 2 * MINUTE)
    await listening()
    expect(live.size).toBeGreaterThan(0)
    expect(sent('POST').length).toBeLessThanOrEqual(2)
  }
)

it.each(['off', 'deselected', 'retry'])(
  'a reset stops a removal that is still reading the password (%s)',
  async (reason) => {
    state.calendars = [calendar('work'), calendar('tasks')]
    await enable('a')
    await listening(2)
    if (reason === 'retry') {
      requests.mockImplementation(refuseRemovals)
      select('work')
      await vi.waitFor(() => expect(unresolved()).toHaveLength(1))
      requests.mockImplementation(dav)
    }
    requests.mockClear()
    // Every lookup, as two removals may run side by side.
    const { open: release, opened } = gate()
    let lookups = 0
    state.lookup = () => {
      lookups++
      return opened
    }
    if (reason === 'off') void enable()
    if (reason === 'deselected') select('work')
    if (reason === 'retry') void handlers().retry()
    await vi.waitFor(() => expect(lookups).toBeGreaterThan(0))
    const reset = resetPush()
    await settle(20100)
    await reset
    release()
    await settle(5000)
    expect(requests).not.toHaveBeenCalled()
    expect(disk).toMatchObject(empty)
  }
)

it('does not register a calendar deselected while the password was being read', async () => {
  await enable('a')
  await listening()
  const { release, reached } = holdLookup(3)
  select('work', 'tasks')
  await reached()
  select('work')
  await settle()
  release()
  await settle(MINUTE)
  expect(sent('POST')).toHaveLength(1)
  expect(live.size).toBe(1)
  select('work', 'tasks')
  await listening(2)
  expect(sent('POST')).toHaveLength(2)
})

it('uses no changed password to remove a registration answered after a reset', async () => {
  const release = hold('POST')
  void enable('a')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  const reset = resetPush()
  await settle(20100)
  await reset
  state.revision = 'r2'
  release()
  await settle(5000)
  expect(sent('DELETE')).toEqual([])
  expect(disk).toMatchObject(empty)
})

it('a removal does not outlive a handover while the password is read', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  const { release, reached } = holdLookup()
  select('work')
  await reached()
  state.writer = false
  handlers().stop()
  release()
  await settle()
  expect(sent('DELETE')).toEqual([])
  state.writer = true
  await restart()
  await vi.waitFor(() => expect(live.size).toBe(1))
  await listening()
  expect(sent('POST')).toHaveLength(2)
})

/* 6. Saved as not in use before every DELETE (see also `unsafe`) */

it('does not remove a calendar that is still saved as registered', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  await settle()
  state.saveFails = true
  select('work')
  await vi.waitFor(() => expect(usePushControl.getState().storageFailed).toBe(true))
  expect(sent('DELETE')).toHaveLength(0)
  await handlers().retry()
  await settle(5 * MINUTE)
  expect(sent('DELETE')).toHaveLength(0)
  state.saveFails = false
  state.calendars = [calendar('work'), calendar('tasks')]
  await restart()
  await listening(2)
  expect(live.size).toBe(2)
  expect(sent('POST')).toHaveLength(2)
})

it('saves again before a retried removal, whose answer may be lost', async () => {
  state.calendars = [calendar('work'), calendar('tasks')]
  await enable('a')
  await listening(2)
  await settle()
  state.saveFails = true
  select('work')
  await vi.waitFor(() => expect(usePushControl.getState().storageFailed).toBe(true))
  state.saveFails = false
  requests.mockImplementation(loseRemovals)
  await handlers().retry()
  expect(sent('DELETE')).toHaveLength(1)
  expect(live.size).toBe(1)
  requests.mockImplementation(dav)
  state.calendars = [calendar('work'), calendar('tasks')]
  await restart()
  await settle()
  expect(sent('POST')).toHaveLength(2)
  await settle(HOUR + 2 * MINUTE)
  await listening(2)
  expect(live.size).toBe(2)
  expect(sent('POST')).toHaveLength(4)
})

it('turning off removes nothing until that is saved', async () => {
  await enable('a')
  await listening()
  state.saveFails = true
  await enable().catch(() => {})
  await handlers()
    .retry()
    .catch(() => {})
  expect(sent('DELETE')).toHaveLength(0)
  state.saveFails = false
  await handlers().retry()
  expect(sent('DELETE')).toHaveLength(1)
  expect(live.size).toBe(0)
  expect(disk.records.size).toBe(0)
})

it('keeps the replaced address until its successor is saved', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(
    only('POST', async (url, init) => {
      state.saveFails = true
      return dav(url, init)
    })
  )
  await settle(50 * MINUTE)
  expect(sent('POST')).toHaveLength(2)
  expect(sent('DELETE')).toHaveLength(0)
  expect(live.size).toBe(2)
  state.saveFails = false
  await settle(2 * MINUTE)
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/2'])
  expect([...saved()]).toEqual(['push_subscription/2'])
  expect(sent('POST')).toHaveLength(2)
})

/* 7. An address can get a new owner, and a request can lose its reason */

/** No cleanup lookup after reset. The server expires the orphan itself. */
async function lateCleanup() {
  const answer = hold('POST')
  void enable('a')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  const reset = resetPush()
  await settle(20100)
  await reset
  expect(disk).toMatchObject(empty)
  requests.mockImplementation(dav)
  await settle(HOUR + 2 * MINUTE)
  live.clear()
  return answer
}

it.each([false, true])(
  'a late cleanup never removes a new registration (same address: %s)',
  async (reuse) => {
    const release = await lateCleanup()
    if (reuse) created = 0
    await enable('a')
    await listening()
    const [active] = [...disk.records.values()].map((r) => r.registrations[0].active)
    release()
    await settle()
    await restart()
    await listening()
    expect(sent('POST')).toHaveLength(2)
    expect([...live]).toEqual([active])
  }
)

it('a late cleanup gives way to a registration that is not answered yet', async () => {
  const release = await lateCleanup()
  created = 0
  const answer = hold('POST')
  await enable('a')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(2))
  release()
  await settle()
  expect(sent('DELETE')).toEqual([])
  answer()
  await listening()
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/1'])
})

it.each([false, true])(
  'a timed-out DELETE cannot hit a reused address (reset=%s)',
  async (reset) => {
    await enable('a')
    await listening()
    const { open, opened } = gate()
    requests.mockImplementation(
      only('DELETE', async (url, init) => {
        await opened // Server has not acted yet and ignores local cancellation.
        return dav(url, init)
      })
    )
    const off = reset ? resetPush() : enable()
    await settle(21000)
    await off
    if (!reset) await restart()
    created = 0
    await enable('a')
    await handlers().retry()
    await settle(5 * MINUTE)
    expect(sent('POST')).toHaveLength(1)
    expect(sent('DELETE')).toHaveLength(1)
    expect(status()).toMatchObject({ live: 0, issue: 'uncertain' })
    open()
    await settle()
    expect(live.size).toBe(0)
    await settle(HOUR)
    await listening()
    expect(sent('POST')).toHaveLength(2)
    expect([...live]).toEqual(['https://dav.invalid/push_subscription/1'])
  }
)

it.each(['second reset', 'handover and back'])('a late cleanup ends with a %s', async (event) => {
  const release = await lateCleanup()
  if (event === 'second reset') await resetPush()
  else {
    state.writer = false
    handlers().stop()
    state.writer = true
  }
  release()
  await settle()
  expect(sent('DELETE')).toEqual([])
})

it.each(['deselected in the account', 'now subscribed', 'turned off'])(
  'sends no registration for a calendar that is %s while a retry waits for the password',
  async (change) => {
    const { release, reached } = holdLookup(3)
    await enable('a')
    await reached()
    const retry = handlers().retry()
    await settle()
    let done: Promise<unknown> = Promise.resolve()
    if (change === 'deselected in the account') state.accounts[0].collections = { calendars: [] }
    if (change === 'now subscribed') state.calendars = [{ ...calendar('work'), isSubscribed: true }]
    if (change === 'turned off') done = enable()
    else reconcile()
    await settle()
    release()
    await settle()
    await Promise.all([retry, done])
    expect(sent('POST')).toEqual([])
    expect(sent('DELETE')).toEqual([])
  }
)

it('notices a deselection that no reconcile has announced yet', async () => {
  const { release, reached } = holdLookup(3)
  await enable('a')
  await reached()
  state.calendars = [calendar('tasks')]
  release()
  await settle()
  expect(sent('POST')).toEqual([])
  // Selected again before the session ever heard of it.
  select('work')
  await listening()
  expect(sent('POST')).toHaveLength(1)
})

it('a removal gives way to an unanswered registration of the same calendar, then goes on', async () => {
  await enable('a')
  await listening()
  const { open: answer, opened } = gate()
  const slow = only('POST', async (url, init) => {
    const response = await dav(url, init)
    await opened
    return response
  })
  requests.mockImplementation((url, init) =>
    init.method === 'DELETE' ? refuseRemovals(url, init) : slow(url, init)
  )
  // Another provider means another record, with the old one left to clean up.
  await handlers().configure(() => ({ origin: 'https://other.invalid', accounts: ['a'] }))
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(2))
  await vi.waitFor(() => expect(sent('DELETE')).toHaveLength(1))
  requests.mockImplementation(dav)
  // Make cleanup due while POST is still inside its transport timeout.
  vi.setSystemTime(Date.now() + 61000)
  reconcile()
  await settle()
  expect(sent('DELETE')).toHaveLength(1)
  answer()
  await vi.waitFor(() => expect(sent('DELETE')).toHaveLength(2))
  await listening()
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/2'])
})

it('does not repeat an unanswered removal once another calendar has that address', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(loseRemovals)
  select('tasks')
  created = 0
  await settle()
  expect(sent('POST')).toHaveLength(1)
  await settle(HOUR + 2 * MINUTE)
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(2))
  await listening()
  requests.mockImplementation(dav)
  const removals = sent('DELETE').length
  await handlers().retry()
  await settle()
  expect(sent('DELETE')).toHaveLength(removals)
  expect(live.size).toBe(1)
  expect(status()).toMatchObject({ live: 1 })
  expect(unresolved()).toEqual([])
})

it('an answer that could not be saved leads to no second registration', async () => {
  const answer = hold('POST')
  await enable('a')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  state.saveFails = true
  const off = enable().catch(() => {})
  await settle()
  answer()
  await settle()
  await off
  await handlers()
    .retry()
    .catch(() => {})
  expect(sent('DELETE')).toHaveLength(0)
  expect([...disk.records.values()][0].registrations[0].pending).toBeGreaterThan(Date.now())
  state.saveFails = false
  await restart()
  await enable('a')
  await settle()
  await handlers().retry()
  expect(sent('POST')).toHaveLength(1)
  expect(status()).toMatchObject({ live: 0, issue: 'uncertain' })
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

it('requires a durable DELETE intent even after demotion was saved', async () => {
  await enable('a')
  await listening()
  state.lookup = () => {
    state.saveFails = true
    return undefined
  }
  await enable().catch(() => {})
  const [record] = disk.records.values()
  expect(record.registrations[0].active).toBeUndefined()
  expect(sent('DELETE')).toHaveLength(0)
  expect(live.size).toBe(1)
  state.lookup = undefined
  state.saveFails = false
  await handlers().retry()
  expect(sent('DELETE')).toHaveLength(1)
  expect(live.size).toBe(0)
})

it('checks ownership and journal deadlines at dispatch, including on renewal', async () => {
  const dispatched: boolean[] = []
  requests.mockImplementation(async (url, init) => {
    const [record] = disk.records.values()
    const r = record.registrations[0]
    if (init.method === 'POST') dispatched.push((r.pending ?? 0) > Date.now())
    if (init.method === 'DELETE')
      dispatched.push(
        r.active !== url && r.locations.includes(url) && (r.deleting?.[url] ?? 0) > Date.now()
      )
    return dav(url, init)
  })
  await enable('a')
  await listening()
  await settle(49 * MINUTE)
  await enable()
  expect(dispatched).toEqual([true, true, true, true])
  expect(live.size).toBe(0)
})

it('holds a new provider across restart after a gateway error on DELETE', async () => {
  await enable('a')
  await listening()
  requests.mockImplementation(only('DELETE', async () => new Response(null, { status: 502 })))
  await enable()
  await restart()
  requests.mockImplementation(dav)
  await handlers().configure(() => ({ origin: 'https://other.invalid', accounts: ['a'] }))
  await handlers().retry()
  await settle(30 * MINUTE)
  expect(sent('POST')).toHaveLength(1)
  expect(sent('DELETE')).toHaveLength(1)
  expect(status()).toMatchObject({ live: 0, issue: 'uncertain' })
  await settle(33 * MINUTE)
  await listening()
  expect(sent('POST')).toHaveLength(2)
  expect(live.size).toBe(1)
})

it('waits for a slow but definitive DELETE before rotating to a reused location', async () => {
  await enable('a')
  await listening()
  const { open, opened } = gate()
  requests.mockImplementation(
    only('DELETE', async (url, init) => {
      await opened
      return dav(url, init)
    })
  )
  created = 0
  const rotate = handlers().configure(() => ({ origin: 'https://other.invalid', accounts: ['a'] }))
  await vi.waitFor(() => expect(sent('DELETE')).toHaveLength(1))
  await settle(4000)
  expect(sent('POST')).toHaveLength(1)
  open()
  await rotate
  await listening()
  expect(order().filter((method) => method === 'POST' || method === 'DELETE')).toEqual([
    'POST',
    'DELETE',
    'POST',
  ])
  expect([...live]).toEqual(['https://dav.invalid/push_subscription/1'])
})
