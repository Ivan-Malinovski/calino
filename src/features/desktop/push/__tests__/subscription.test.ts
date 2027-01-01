import { clearRejection, signInKey } from '@/features/caldav/client/authRejections'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CalDAVAccount, CalDAVCalendar } from '@/features/caldav/types'
import { resetPush, stopPush, suspendPush, usePushControl } from '../control'
import { eligible } from '../dav'
import { PushError } from '../errors'
import { invalidations } from '../session'
import type { PushConfig, PushRecord } from '../store'
import { MAX_ACCOUNTS, reconcile, startManager } from '../subscription'
import { encrypt, ns, props } from './sender'

const state = vi.hoisted(() => ({
  writer: true,
  unlocked: true,
  accounts: [] as CalDAVAccount[],
  calendars: [] as CalDAVCalendar[],
  /** Encrypted credential version per id. */
  revisions: {} as Record<string, string>,
  running: undefined as Promise<void> | undefined,
  inFlight: vi.fn(),
  listen: vi.fn(),
  credential: vi.fn(),
  saveFails: false,
}))
/** What a restart finds. Cloned, so unsaved changes cannot leak into it. */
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
vi.mock('../../tauri', () => ({ isDesktop: true, invoke: async () => true }))
vi.mock('../stream', () => ({ listen: state.listen }))
vi.mock('@/features/caldav/hooks/syncAccess', () => ({
  hasSyncAccess: () => state.writer && state.unlocked,
}))
vi.mock('@/features/caldav/hooks/useCalDAV', () => ({ currentAccountSync: state.inFlight }))
vi.mock('@/features/caldav/client/credentials', () => ({
  getCredentialById: state.credential,
  storedRevision: (id: string) => state.revisions[id],
  pushCredentialRevision: async (id: string) => state.revisions[id],
}))
vi.mock('@/features/caldav/sync/accountStorage', () => ({
  getAccountById: (id: string) => state.accounts.find((a) => a.id === id),
  getAllCalendars: () => state.calendars,
  getCalendarsByAccountId: (id: string) => state.calendars.filter((c) => c.accountId === id),
}))
vi.mock('@/lib/tabSession', () => ({
  isWriter: () => state.writer,
  trackTabWork: (p: Promise<unknown>) => p,
}))
vi.mock('@/store/configStore', () => ({
  useConfigStore: { getState: () => ({ configLoaded: true, runtimeConfigFailed: false }) },
}))

const origin = 'https://notify.invalid'
const server = (id: string) => `https://dav-${id}.invalid`
const account = (id: string, extra: Partial<CalDAVAccount> = {}): CalDAVAccount => ({
  id,
  credentialId: 'c-' + id,
  username: 'user-' + id,
  serverUrl: server(id) + '/dav/',
  protocol: 'caldav',
  proxyUrl: null,
  createdAt: '',
  name: id,
  lastSyncAt: null,
  calendarUserAddress: null,
  ...extra,
})
const calendar = (accountId: string, name: string): CalDAVCalendar => ({
  accountId,
  url: `${server(accountId)}/dav/${name}/`,
  id: accountId + name,
  name,
  color: '',
  ctag: null,
  syncToken: null,
  isVisible: true,
  isDefault: false,
})

const live = new Set<string>()
let created = 0
const lifetime = 3600000
const posted = () =>
  new Response(null, {
    status: 201,
    headers: {
      Location: `/push_subscription/${++created}`,
      Expires: new Date(Date.now() + lifetime).toUTCString(),
    },
  })
async function dav(url: string, options: RequestInit): Promise<Response> {
  const { origin: host, pathname } = new URL(url)
  switch (options.method) {
    case 'OPTIONS':
      return new Response(null, { headers: { DAV: '1, calendar-access, webdav-push' } })
    case 'PROPFIND':
      return new Response(
        props.replace('/dav/work/', pathname).replace('>events<', `>${host}${pathname}<`),
        { status: 207 }
      )
    case 'POST': {
      const response = posted()
      live.add(host + response.headers.get('Location'))
      return response
    }
    case 'DELETE':
      return new Response(null, { status: live.delete(url) ? 204 : 404 })
    default:
      throw new Error('Unexpected request')
  }
}
const requests = vi.fn(dav)
const sent = (method: string) => requests.mock.calls.filter(([, init]) => init.method === method)
const sync = vi.fn<(id: string) => Promise<void>>(async () => {})

interface Stream {
  endpoint: string
  topic: string
  signal: AbortSignal
  receive: (data: string) => void
  end: () => void
}
let streams: Stream[]
const openStreams = () => streams.filter((s) => !s.signal.aborted)
const statusOf = (id: string) => usePushControl.getState().accounts[id]
const listening = (id: string, count = 1) =>
  vi.waitFor(() => expect(statusOf(id)).toMatchObject({ state: 'listening', live: count }))
const unresolved = () => usePushControl.getState().unresolved
const enable = (...accounts: string[]) =>
  usePushControl.getState().handlers!.configure(() => ({ origin, accounts }))
const settle = () => vi.advanceTimersByTimeAsync(1000)
function push(stream: Stream, topic: string, registration: string, provider = stream.topic) {
  const message = encrypt(
    `<push-message xmlns="${ns}"><topic>${topic}</topic><content-update>
    <sync-token xmlns="DAV:">ignore</sync-token><href xmlns="DAV:">https://evil.invalid</href>
    </content-update></push-message>`,
    registration
  )
  const data = JSON.stringify({ event: 'message', topic: provider, encoding: 'base64', message })
  stream.receive(data)
  return data
}
const bodyFor = (url: string) =>
  String(
    sent('POST')
      .filter(([target]) => target === url)
      .at(-1)?.[1].body
  )

// In-memory reset deadlines survive a manager restart within a test.
let day = 0
let dispose: () => void
beforeEach(() => {
  vi.clearAllMocks()
  requests.mockReset().mockImplementation(dav)
  sync.mockReset().mockResolvedValue(undefined)
  state.inFlight.mockReset().mockImplementation(() => state.running)
  vi.useFakeTimers()
  vi.setSystemTime(new Date(Date.UTC(2026, 11, ++day)))
  vi.stubGlobal('fetch', requests)
  Object.assign(state, { writer: true, unlocked: true, running: undefined, saveFails: false })
  disk.config = { origin: '', accounts: [] }
  disk.records.clear()
  live.clear()
  created = 0
  streams = []
  state.accounts = [account('a'), account('b')]
  state.calendars = [calendar('a', 'work'), calendar('a', 'tasks'), calendar('b', 'home')]
  state.revisions = { 'c-a': 'r1', 'c-b': 'r1' }
  state.credential.mockImplementation(async (id: string) => ({
    id,
    username: 'user-' + id.slice(2),
    password: 'synthetic-' + id,
    serverUrl: server(id.slice(2)) + '/dav/',
  }))
  state.listen.mockImplementation(
    (endpoint: string, signal: AbortSignal, receive: Stream['receive']) => {
      const topic = new URL(endpoint).pathname.slice(1)
      return new Promise<void>((resolve) => {
        streams.push({ endpoint, topic, signal, receive, end: resolve })
        signal.addEventListener('abort', () => resolve(), { once: true })
        receive(JSON.stringify({ event: 'open', topic }))
      })
    }
  )
  usePushControl.setState({ accounts: {}, unresolved: [], storageFailed: false })
  dispose = startManager(sync)
})
afterEach(async () => {
  dispose()
  await settle()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function restart() {
  dispose()
  await settle()
  dispose = startManager(sync)
}

it('is off by default and contacts nobody', async () => {
  await settle()
  expect(usePushControl.getState().config).toEqual({ origin: '', accounts: [] })
  expect(requests).not.toHaveBeenCalled()
  expect(state.listen).not.toHaveBeenCalled()
  expect(state.credential).not.toHaveBeenCalled()
})

it('only accepts selected calendars on the account server, with a safe proxy', () => {
  const calendars = [
    calendar('a', 'work'),
    { ...calendar('a', 'feed'), isSubscribed: true },
    { ...calendar('a', 'x'), url: 'https://elsewhere.invalid/x/' },
    { ...calendar('a', 'x'), url: server('a') + '/push_subscription/x' },
    { ...calendar('a', 'x'), url: server('a') + '/dav/x/?token=1' },
    { ...calendar('a', 'Calino Settings') },
    calendar('b', 'home'),
  ]
  const urls = (extra?: Partial<CalDAVAccount>) =>
    eligible(account('a', extra), calendars).map((c) => c.name)
  expect(urls()).toEqual(['work'])
  expect(urls({ proxyUrl: 'https://proxy.invalid' })).toEqual(['work'])
  expect(urls({ proxyUrl: 'http://localhost:8080' })).toEqual(['work'])
  expect(urls({ proxyUrl: 'http://proxy.invalid' })).toEqual([])
  expect(urls({ protocol: 'jmap' })).toEqual([])
  expect(urls({ serverUrl: 'http://dav-a.invalid/dav/' })).toEqual([])
  expect(urls({ collections: { calendars: [] } })).toEqual([])
})

it('registers every calendar of two accounts over one stream each, with separate secrets', async () => {
  await enable('a', 'b')
  await listening('a', 2)
  await listening('b')
  expect(openStreams()).toHaveLength(2)
  expect(new Set(streams.map((s) => s.endpoint)).size).toBe(2)
  expect(sent('POST').map(([url]) => url)).toEqual(
    expect.arrayContaining(state.calendars.map((c) => c.url))
  )
  expect(sent('POST')).toHaveLength(3)
  const secret = (body: string) => body.match(/<auth-secret>(.*)<\/auth-secret>/)![1]
  const [work, tasks, home] = state.calendars.map((c) => bodyFor(c.url))
  expect(secret(work)).toBe(secret(tasks))
  expect(secret(work)).not.toBe(secret(home))
  for (const [url, options] of requests.mock.calls) {
    const id = new URL(url).hostname.match(/^dav-(.)\.invalid$/)![1]
    const expected = 'Basic ' + btoa(`user-${id}:synthetic-c-${id}`)
    expect(options).toMatchObject({
      redirect: 'error',
      credentials: 'omit',
      maxRedirections: 0,
      headers: { Authorization: expected },
    })
    expect(String(options.body)).not.toContain('synthetic')
  }
  // Changes from before the registration are never announced, so read once.
  await settle()
  expect(sync.mock.calls.flat().sort()).toEqual(['a', 'b'])
})

it('syncs only the announced account and groups its calendars into one read', async () => {
  await enable('a', 'b')
  await listening('a', 2)
  await listening('b')
  await settle()
  sync.mockClear()
  const [work, tasks, home] = state.calendars.map((c) => c.url)
  const stream = streams.find((s) => bodyFor(work).includes(s.endpoint))!
  push(stream, 'unknown', bodyFor(work))
  push(stream, work, bodyFor(work), 'upAAAAAAAAAAAA')
  push(stream, home, bodyFor(work)) // another account's topic
  push(stream, work, bodyFor(home)) // another account's key
  stream.receive('not json')
  stream.receive('x'.repeat(9000))
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).not.toHaveBeenCalled()
  const data = push(stream, work, bodyFor(work))
  push(stream, tasks, bodyFor(tasks))
  await vi.waitFor(() => expect(sync).toHaveBeenCalledExactlyOnceWith('a'))
  stream.receive(data) // replayed by the provider
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).toHaveBeenCalledTimes(1)
  expect(requests.mock.calls.every(([url]) => !url.includes('evil'))).toBe(true)
})

it('reuses saved registrations after a restart, and catches up', async () => {
  await enable('a')
  await listening('a', 2)
  await settle()
  const [{ endpoint }] = streams
  requests.mockClear()
  sync.mockClear()
  await restart()
  await listening('a', 2)
  await settle()
  expect(requests).not.toHaveBeenCalled()
  expect(openStreams().map((s) => s.endpoint)).toEqual([endpoint])
  expect(sync).toHaveBeenCalledExactlyOnceWith('a')
})

it('renews in place and removes the resource a server replaced', async () => {
  state.calendars = [calendar('b', 'home')]
  await enable('b')
  await listening('b')
  const body = bodyFor(state.calendars[0].url)
  await vi.advanceTimersByTimeAsync(lifetime * 0.8 + 1000)
  expect(sent('POST')).toHaveLength(2)
  const field = (text: string) => text.match(/<push-resource>.*<\/auth-secret>/s)![0]
  expect(field(String(sent('POST')[1][1].body))).toBe(field(body))
  await vi.waitFor(() => expect([...live]).toEqual([server('b') + '/push_subscription/2']))
  expect(openStreams()).toHaveLength(1)
})

it('rotates keys and address after a week', async () => {
  await enable('b')
  await listening('b')
  const [first] = streams
  await vi.advanceTimersByTimeAsync(7 * 24 * lifetime)
  reconcile()
  await vi.waitFor(() => expect(first.signal.aborted).toBe(true))
  await listening('b')
  expect(openStreams()).toHaveLength(1)
  expect(openStreams()[0].endpoint).not.toBe(first.endpoint)
  expect(live.size).toBe(1)
  expect(disk.records.size).toBe(1)
})

it('removes only what was turned off or deselected', async () => {
  await enable('a', 'b')
  await listening('a', 2)
  await listening('b')
  state.calendars = state.calendars.filter((c) => c.name !== 'tasks')
  reconcile()
  await listening('a', 1)
  await vi.waitFor(() => expect(live.size).toBe(2))
  await enable('b')
  await settle()
  expect([...live].every((url) => url.startsWith(server('b')))).toBe(true)
  expect(openStreams()).toHaveLength(1)
  expect(unresolved()).toEqual([])
  expect([...disk.records.values()].map((r) => r.accountId)).toEqual(['b'])
})

it('keeps registrations on lock and handover without sending anything', async () => {
  await enable('a')
  await listening('a', 2)
  requests.mockClear()
  state.unlocked = false
  stopPush()
  reconcile()
  await settle()
  expect(openStreams()).toHaveLength(0)
  state.unlocked = true
  reconcile()
  await listening('a', 2)
  state.writer = false
  stopPush()
  reconcile()
  await settle()
  expect(openStreams()).toHaveLength(0)
  expect(requests).not.toHaveBeenCalled()
  expect(live.size).toBe(2)
})

it('removes registrations with the old credentials before an account edit', async () => {
  await enable('a')
  await listening('a', 2)
  const [first] = streams
  const resume = await suspendPush('a')
  expect(live.size).toBe(0)
  expect(first.signal.aborted).toBe(true)
  reconcile()
  await settle()
  expect(openStreams()).toHaveLength(0)
  state.revisions['c-a'] = 'r2'
  resume!()
  await listening('a', 2)
  expect(openStreams()[0].endpoint).not.toBe(first.endpoint)
})

it('never cleans up with replaced credentials, and says what is left', async () => {
  await enable('a')
  await listening('a', 2)
  // The same credential id, changed without the edit flow.
  state.revisions['c-a'] = 'r2'
  reconcile()
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'a', count: 2 }]))
  await listening('a', 2)
  expect(sent('DELETE')).toEqual([])
  expect(unresolved()[0].until).toBeGreaterThan(Date.now())
  // The server drops them itself. Then there is nothing left to report.
  await vi.advanceTimersByTimeAsync(lifetime + 120000)
  reconcile()
  await vi.waitFor(() => expect(unresolved()).toEqual([]))
  expect(disk.records.size).toBe(1)
})

it('rejects a hint or request once the account changed', async () => {
  await enable('b')
  await listening('b')
  await settle()
  requests.mockClear()
  state.accounts = [account('b', { serverUrl: 'https://replacement.invalid/dav/' })]
  await vi.advanceTimersByTimeAsync(lifetime)
  expect(requests).not.toHaveBeenCalled()
})

it('does not repeat a registration whose answer was lost, even after a restart', async () => {
  requests.mockImplementation(async (url, init) => {
    const response = await dav(url, init)
    if (init.method === 'POST') throw new TypeError('secret network detail')
    return response
  })
  await enable('b')
  await vi.waitFor(() => expect(statusOf('b')).toMatchObject({ issue: 'uncertain' }))
  await vi.advanceTimersByTimeAsync(lifetime / 2)
  await restart()
  await vi.waitFor(() =>
    expect(statusOf('b')).toMatchObject({ state: 'failed', issue: 'uncertain' })
  )
  expect(sent('POST')).toHaveLength(1)
  // The registration exists, so its messages still count.
  sync.mockClear()
  const { url } = state.calendars[2]
  push(openStreams()[0], url, bodyFor(url))
  await vi.waitFor(() => expect(sync).toHaveBeenCalledWith('b'))
  requests.mockImplementation(dav)
  await vi.advanceTimersByTimeAsync(lifetime / 2 + 180000)
  await listening('b')
  expect(sent('POST')).toHaveLength(2)
  expect(JSON.stringify(usePushControl.getState())).not.toContain('secret')
})

it.each(['https://evil.invalid/push_subscription/x', '/dav/home/', ''])(
  'never sends a DELETE to the unexpected address "%s"',
  async (location) => {
    requests.mockImplementation(async (url, init) =>
      init.method === 'POST'
        ? new Response(null, {
            status: 201,
            headers: {
              Location: location,
              Expires: new Date(Date.now() + lifetime).toUTCString(),
            },
          })
        : dav(url, init)
    )
    await enable('b')
    await vi.waitFor(() => expect(statusOf('b')).toMatchObject({ issue: 'uncertain' }))
    await enable()
    await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'b', count: 1 }]))
    expect(sent('DELETE')).toEqual([])
  }
)

it.each([0, 24 * lifetime])('drops a registration with lifetime %i', async (ms) => {
  requests.mockImplementation(async (url, init) => {
    const response = await dav(url, init)
    if (init.method === 'POST') {
      response.headers.set('Expires', new Date(Date.now() + ms).toUTCString())
      if (!ms) live.delete(new URL(response.headers.get('Location')!, url).href)
    }
    return response
  })
  await enable('b')
  await vi.waitFor(() =>
    expect(statusOf('b')).toMatchObject({ state: 'failed', issue: 'rejected' })
  )
  expect(live.size).toBe(0)
  expect(sent('DELETE')).toHaveLength(ms ? 1 : 0)
  expect(sent('POST')).toHaveLength(1)
})

it('keeps failed removals across a restart and retries them', async () => {
  await enable('b')
  await listening('b')
  requests.mockImplementation(async (url, init) =>
    init.method === 'DELETE' ? new Response(null, { status: 409 }) : dav(url, init)
  )
  await enable()
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'b', count: 1 }]))
  await restart()
  await vi.waitFor(() => expect(unresolved()).toMatchObject([{ accountId: 'b', count: 1 }]))
  requests.mockImplementation(dav)
  await usePushControl.getState().handlers!.retry()
  expect(unresolved()).toEqual([])
  expect(live.size).toBe(0)
  expect(disk.records.size).toBe(0)
})

it('waits for a late registration before removing it on disable', async () => {
  let answer!: () => void
  requests.mockImplementation(async (url, init) => {
    const response = await dav(url, init)
    if (init.method === 'POST')
      await new Promise<void>((resolve) => {
        answer = resolve
      })
    return response
  })
  await enable('b')
  await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
  const off = enable()
  await settle()
  expect(sent('DELETE')).toEqual([])
  answer()
  await settle()
  await off
  expect(live.size).toBe(0)
  expect(unresolved()).toEqual([])
})

it('does not register if the attempt cannot be saved first', async () => {
  await enable()
  state.saveFails = true
  await enable('b').catch(() => {})
  await settle()
  expect(sent('POST')).toEqual([])
  expect(usePushControl.getState().storageFailed).toBe(true)
})

it('stays on scheduled refresh when the server has no push, without using the provider', async () => {
  requests.mockImplementation(
    async () => new Response(null, { headers: { DAV: '1, calendar-access' } })
  )
  await enable('a')
  await vi.waitFor(() =>
    expect(statusOf('a')).toMatchObject({ state: 'failed', issue: 'unsupported' })
  )
  expect(requests).toHaveBeenCalledTimes(2)
  expect(state.listen).not.toHaveBeenCalled()
})

it('asks a server that rejects the sign-in only once', async () => {
  requests.mockImplementation(async () => new Response(null, { status: 401 }))
  await enable('a')
  await vi.waitFor(() => expect(statusOf('a')).toMatchObject({ issue: 'auth' }))
  await vi.advanceTimersByTimeAsync(3600000)
  expect(requests).toHaveBeenCalledTimes(1)
  clearRejection(signInKey(state.accounts[0].serverUrl, await state.credential('c-a'), null))
})

it('backs off after lost streams, then catches up without registering again', async () => {
  await enable('b')
  await listening('b')
  await settle()
  sync.mockClear()
  state.listen.mockRejectedValueOnce(new PushError('providerBlocked'))
  streams[0].end()
  await vi.waitFor(() => expect(statusOf('b')).toMatchObject({ state: 'retrying' }))
  await vi.waitFor(() => expect(statusOf('b')).toMatchObject({ issue: 'providerBlocked' }), {
    timeout: 3000,
  })
  expect(state.listen).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(state.listen).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(2500)
  expect(state.listen).toHaveBeenCalledTimes(3)
  await listening('b')
  await settle()
  expect(sync).toHaveBeenCalledExactlyOnceWith('b')
  expect(sent('POST')).toHaveLength(1)
})

it('limits accounts, and refuses the calendar server as provider', async () => {
  const ids = ['a', 'b', 'd', 'e', 'f']
  state.accounts = ids.map((id) => account(id))
  state.calendars = ids.map((id) => calendar(id, 'work'))
  for (const id of ids) state.revisions['c-' + id] = 'r1'
  await enable(...ids)
  await settle()
  expect(openStreams()).toHaveLength(MAX_ACCOUNTS)
  await usePushControl
    .getState()
    .handlers!.configure(() => ({ origin: server('a'), accounts: ['a'] }))
  await settle()
  expect(openStreams()).toHaveLength(0)
  expect(live.size).toBe(0)
})

it('routes requests through the account proxy and refuses a redirected answer', async () => {
  state.accounts = [account('b', { proxyUrl: 'https://proxy.invalid' })]
  let final: string | undefined = undefined
  requests.mockImplementation(async (url, init) => {
    const proxied = new URL(url)
    expect(proxied.origin).toBe('https://proxy.invalid')
    const [, host, ...path] = proxied.pathname.split('/')
    const target = decodeURIComponent(host) + '/' + path.join('/')
    const response = await dav(target, init)
    response.headers.set('X-Target-URL', final ?? target)
    return response
  })
  await enable('b')
  await listening('b')
  await enable()
  expect(live.size).toBe(0)
  final = 'https://elsewhere.invalid/'
  await enable('b')
  await vi.waitFor(() => expect(statusOf('b')).toMatchObject({ issue: 'davBlocked' }))
  expect(live.size).toBe(0)
})

it('reset removes registrations and every saved trace, and push can be used again', async () => {
  await enable('a')
  await listening('a', 2)
  await resetPush()
  expect(live.size).toBe(0)
  expect(disk).toMatchObject({ config: { origin: '', accounts: [] }, records: new Map() })
  await enable('a')
  await listening('a', 2)
})

it('debounces bursts and retains one invalidation during a slow sync', async () => {
  let finish!: () => void
  const read = vi.fn(async () => {})
  read.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const notify = invalidations(() => state.writer, read)
  notify()
  notify()
  await vi.advanceTimersByTimeAsync(800)
  notify()
  notify()
  await vi.advanceTimersByTimeAsync(2000)
  expect(read).toHaveBeenCalledTimes(1)
  finish()
  await vi.advanceTimersByTimeAsync(800)
  expect(read).toHaveBeenCalledTimes(2)
  notify()
  state.writer = false
  await vi.advanceTimersByTimeAsync(800)
  expect(read).toHaveBeenCalledTimes(2)
})

it('coalesces hints while another sync of the account is running', async () => {
  await enable('b')
  await listening('b')
  await settle()
  sync.mockClear()
  let finish!: () => void
  state.running = new Promise((resolve) => {
    finish = resolve
  })
  const { url } = state.calendars[2]
  state.inFlight.mockClear()
  push(streams[0], url, bodyFor(url))
  // Decryption runs in real time, so wait for its effect rather than a delay.
  await vi.waitFor(() => expect(state.inFlight).toHaveBeenCalled())
  push(streams[0], url, bodyFor(url))
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).not.toHaveBeenCalled()
  state.running = undefined
  finish()
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).toHaveBeenCalledTimes(1)
})

// Independent holdouts from reviewer-edge.test.ts
it('failed demotion save does not allow DELETE while durable record says active', async () => {
  await enable('a')
  await listening('a', 2)
  await settle()
  const all = state.calendars
  state.saveFails = true
  state.calendars = all.filter((c) => c.name !== 'tasks')
  reconcile()
  await vi.waitFor(() => expect(usePushControl.getState().storageFailed).toBe(true))
  expect(sent('DELETE')).toHaveLength(0)
  await usePushControl.getState().handlers!.retry()
  const tasks = [...disk.records.values()][0].registrations.find((r) =>
    r.collection.endsWith('/tasks/')
  )!
  expect(live.has(tasks.active!)).toBe(true)
  state.saveFails = false
  state.calendars = all
  await restart()
  await listening('a', 2)
  expect(live.size).toBe(2)
})
it('POST waiting for credential lookup cannot start after reset has completed', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  requests.mockImplementation(async (url, init) => {
    const response = await dav(url, init)
    if (init.method === 'POST') throw new TypeError('lost reply')
    return response
  })
  const get = state.credential.getMockImplementation()!
  let n = 0
  state.credential.mockImplementation(async (id: string) => {
    if (++n === 3) await gate
    return get(id)
  })
  await enable('b')
  await vi.waitFor(() => expect(n).toBe(3))
  expect(sent('POST')).toHaveLength(0)
  const done = resetPush()
  await vi.advanceTimersByTimeAsync(20100)
  await done
  expect(disk.records.size).toBe(0)
  release()
  await settle()
  expect(sent('POST')).toHaveLength(0)
})

// Independent holdouts from reviewer-original.test.ts
it('retry deletes a deselected calendar while another is still live', async () => {
  await enable('a')
  await listening('a', 2)
  requests.mockImplementation(async (url, init) =>
    init.method === 'DELETE' ? new Response(null, { status: 409 }) : dav(url, init)
  )
  state.calendars = state.calendars.filter((c) => c.name !== 'tasks')
  reconcile()
  await vi.waitFor(() => expect(unresolved()).toHaveLength(1))
  requests.mockImplementation(dav)
  await usePushControl.getState().handlers!.retry()
  expect(sent('DELETE')).toHaveLength(2)
  expect(unresolved()).toEqual([])
})
it('late DELETE failure cannot resurrect keys after reset', async () => {
  requests.mockImplementation(async (url, init) => {
    if (['POST', 'DELETE'].includes(init.method!))
      await new Promise((resolve) => setTimeout(resolve, 12000))
    return init.method === 'DELETE' ? new Response(null, { status: 503 }) : dav(url, init)
  })
  await enable('b')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  const done = resetPush()
  await vi.advanceTimersByTimeAsync(20100)
  await done
  expect(disk.records.size).toBe(0)
  await vi.advanceTimersByTimeAsync(5000)
  expect([...disk.records.values()].filter((r) => !!r.receiver)).toHaveLength(0)
})
it('re-enable after a lost DELETE response restores service', async () => {
  await enable('b')
  await listening('b')
  requests.mockImplementation(async (url, init) => {
    const response = await dav(url, init)
    if (init.method === 'DELETE') throw new TypeError('response lost')
    return response
  })
  await enable()
  expect(live.size).toBe(0)
  requests.mockImplementation(dav)
  await enable('b')
  await settle()
  expect(sent('POST')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(lifetime + 120000)
  await listening('b')
  expect(live.size).toBe(1)
})
it('renewal removal failures are visible and actionable', async () => {
  await enable('b')
  await listening('b')
  requests.mockImplementation(async (url, init) =>
    init.method === 'DELETE' ? new Response(null, { status: 503 }) : dav(url, init)
  )
  await vi.advanceTimersByTimeAsync(lifetime * 0.8 + 1000)
  expect(live.size).toBe(2)
  expect(unresolved()).toHaveLength(1)
})
it('does not count an unconfirmed lifetime when deletion fails', async () => {
  requests.mockImplementation(async (url, init) => {
    if (init.method === 'DELETE') return new Response(null, { status: 503 })
    const response = await dav(url, init)
    if (init.method === 'POST') response.headers.delete('Expires')
    return response
  })
  await enable('b')
  await vi.waitFor(() => expect(statusOf('b')?.issue).toBe('rejected'))
  expect(statusOf('b')?.live).toBe(0)
})
it('forgets expired resources even if DELETE always fails', async () => {
  await enable('b')
  await listening('b')
  requests.mockImplementation(async (url, init) =>
    init.method === 'DELETE' ? new Response(null, { status: 503 }) : dav(url, init)
  )
  await vi.advanceTimersByTimeAsync(lifetime * 8 + 1000)
  const r = [...disk.records.values()][0].registrations[0]
  expect(r.locations.length).toBeLessThanOrEqual(2)
})

// Independent holdouts from reviewer-third.test.ts
function gate() {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { open, wait }
}
const retry = () => usePushControl.getState().handlers!.retry()
it.each([false, true])(
  'late response cleanup cannot delete the new active address (reuse=%s)',
  async (reuse) => {
    const response = gate()
    requests.mockImplementation(async (url, init) => {
      if (init.method === 'POST' && sent('POST').length === 2 && reuse) created = 0
      const result = await dav(url, init)
      if (init.method === 'POST' && sent('POST').length === 1) await response.wait
      return result
    })
    await enable('b')
    await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
    const done = resetPush()
    await vi.advanceTimersByTimeAsync(20100)
    await done
    expect(disk.records.size).toBe(0)
    const reads = state.credential.mock.calls.length
    response.open()
    await settle()
    expect(state.credential).toHaveBeenCalledTimes(reads)
    expect(sent('DELETE')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(lifetime + 120000)
    live.clear() // The previous server lease expired.

    await enable('b')
    await listening('b')
    const active = [...disk.records.values()][0].registrations[0].active!
    expect(live.has(active)).toBe(true)
    await settle()
    await restart()
    await listening('b')
    expect(sent('POST')).toHaveLength(2)
    expect([...live]).toEqual([active])
  }
)
it('selection removed while retry awaits POST credentials', async () => {
  const lookup = gate()
  const get = state.credential.getMockImplementation()!
  let n = 0
  state.credential.mockImplementation(async (id) => {
    if (++n === 3) await lookup.wait
    return get(id)
  })
  await enable('b')
  await vi.waitFor(() => expect(n).toBe(3))
  const pending = retry()
  await settle()
  state.accounts[1].collections = { calendars: [] }
  reconcile()
  await settle()
  expect(eligible(state.accounts[1], state.calendars)).toEqual([])
  lookup.open()
  await settle()
  await pending
  expect(sent('POST')).toHaveLength(0)
})
it('delayed POST with failed response save and failed cleanup saves survives restart without another POST', async () => {
  const response = gate()
  requests.mockImplementation(async (url, init) => {
    const result = await dav(url, init)
    if (init.method === 'POST') await response.wait
    return result
  })
  await enable('b')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  state.saveFails = true
  const off = enable().catch(() => {})
  await settle()
  response.open()
  await settle()
  await off
  await retry().catch(() => {})
  expect(sent('DELETE')).toHaveLength(0)
  expect([...disk.records.values()][0].registrations[0].pending).toBeGreaterThan(Date.now())
  state.saveFails = false
  await restart()
  await enable('b')
  await settle()
  await retry()
  expect(sent('POST')).toHaveLength(1)
  expect(statusOf('b')).toMatchObject({ live: 0, issue: 'uncertain' })
})
it('synced calendar becomes subscribed while retry awaits POST credentials', async () => {
  const lookup = gate()
  const get = state.credential.getMockImplementation()!
  let n = 0
  state.credential.mockImplementation(async (id) => {
    if (++n === 3) await lookup.wait
    return get(id)
  })
  await enable('b')
  await vi.waitFor(() => expect(n).toBe(3))
  const pending = retry()
  await settle()
  state.calendars = state.calendars.map((c) =>
    c.accountId === 'b' ? { ...c, isSubscribed: true } : c
  )
  reconcile()
  await settle()
  expect(eligible(state.accounts[1], state.calendars)).toEqual([])
  lookup.open()
  await settle()
  await pending
  expect(sent('POST')).toHaveLength(0)
})
it('second completed reset fences late discard still preparing credentials', async () => {
  const response = gate()
  requests.mockImplementation(async (url, init) => {
    const result = await dav(url, init)
    if (init.method === 'POST') await response.wait
    return result
  })
  await enable('b')
  await vi.waitFor(() => expect(sent('POST')).toHaveLength(1))
  const done = resetPush()
  await vi.advanceTimersByTimeAsync(20100)
  await done
  const reads = state.credential.mock.calls.length
  response.open()
  await settle()
  expect(state.credential).toHaveBeenCalledTimes(reads)
  expect(sent('DELETE')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(lifetime + 120000)
  live.clear() // The previous server lease expired.

  await resetPush()
  expect(sent('DELETE')).toHaveLength(0)
  await settle()
  expect(sent('DELETE')).toHaveLength(0)
})
