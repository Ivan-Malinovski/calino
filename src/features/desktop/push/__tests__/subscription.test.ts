import { encrypt, ns, props } from './sender'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { subscribeDesktop } from '../subscription'
import { invalidations } from '../session'
import { current } from '../dav'
import type { CalDAVAccount, CalDAVCalendar } from '@/features/caldav/types'

const state = vi.hoisted(() => ({
  writer: true,
  snapshot: vi.fn(),
  running: undefined as Promise<void> | undefined,
  account: undefined as CalDAVAccount | undefined,
  calendars: [] as CalDAVCalendar[],
  listen: vi.fn(),
  credential: vi.fn(),
}))
vi.mock('../../tauri', () => ({ isDesktop: true, invoke: async () => true }))
vi.mock('../stream', () => ({ listen: state.listen }))
vi.mock('@/features/caldav/hooks/useCalDAV', () => ({ currentAccountSync: state.snapshot }))
vi.mock('@/features/caldav/client/credentials', () => ({ getCredentialById: state.credential }))
vi.mock('@/features/caldav/sync/accountStorage', () => ({
  getAccountById: () => state.account,
  getCalendarsByAccountId: () => state.calendars,
}))
vi.mock('@/lib/tabSession', () => ({
  isWriter: () => state.writer,
  trackTabWork: (p: Promise<unknown>) => p,
}))
vi.mock('@/store/configStore', () => ({
  useConfigStore: { getState: () => ({ configLoaded: true, isUnlocked: true }) },
}))

const origin = 'https://notify.invalid'
const target = {
  accountId: 'a',
  credentialId: 'c',
  username: 'test',
  serverUrl: 'https://dav.invalid/dav/',
  collection: 'https://dav.invalid/dav/work/',
}
const requests = vi.fn(async (_url: string, options: RequestInit) => {
  switch (options.method) {
    case 'OPTIONS':
      return new Response(null, { headers: { DAV: '1, calendar-access, webdav-push' } })
    case 'PROPFIND':
      return new Response(props, { status: 207 })
    case 'POST':
      return registered()
    case 'DELETE':
      return new Response(null, { status: 204 })
    default:
      throw new Error('Unexpected request')
  }
})
function registered(location = '/push_subscription/opaque') {
  return new Response(null, {
    status: 201,
    headers: { Location: location, Expires: new Date(Date.now() + 300000).toUTCString() },
  })
}
const methods = () => requests.mock.calls.map(([, init]) => init.method)
const sync = vi.fn(async () => {})
const status = vi.fn()
const begin = () => subscribeDesktop(target, origin, sync, status)
let message: (data: string) => void
let disconnect: () => void
let topic: string
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
  vi.stubGlobal('fetch', requests)
  state.writer = true
  state.running = undefined
  state.account = {
    ...target,
    id: 'a',
    protocol: 'caldav',
    proxyUrl: null,
    createdAt: '',
    name: 'A',
    lastSyncAt: null,
  }
  state.calendars = [
    {
      accountId: 'a',
      url: target.collection,
      id: 'work',
      name: 'Work',
      color: '',
      ctag: null,
      syncToken: null,
      isVisible: true,
      isDefault: true,
    },
  ]
  state.credential.mockResolvedValue({
    id: 'c',
    username: 'test',
    password: 'synthetic',
    serverUrl: target.serverUrl,
  })
  state.listen.mockImplementation(
    (endpoint: string, signal: AbortSignal, receive: typeof message) => {
      message = receive
      topic = new URL(endpoint).pathname.slice(1)
      message(JSON.stringify({ event: 'open', topic }))
      return new Promise<void>((resolve) => {
        disconnect = resolve
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
    }
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('does no work for readers, stale accounts, proxies, or unselected collections', async () => {
  state.writer = false
  await begin()()
  state.writer = true
  const account = state.account!
  for (const changed of [
    { credentialId: 'stale' },
    { username: 'other' },
    { collections: { calendars: [] } },
    { proxyUrl: 'https://proxy.invalid' },
    { protocol: 'jmap' as const },
  ]) {
    state.account = { ...account, ...changed }
    expect(current(target, state.account, state.calendars)).toBe(false)
    await begin()()
  }
  expect(state.credential).not.toHaveBeenCalled()
  expect(requests).not.toHaveBeenCalled()
})

it('catches up one selected account after initial registration even if no notification arrives', async () => {
  let finishRegistration!: () => void
  let remoteVersion = 0
  let localVersion = 0
  requests
    .mockResolvedValueOnce(new Response(null, { headers: { DAV: 'webdav-push' } }))
    .mockResolvedValueOnce(new Response(props, { status: 207 }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRegistration = () => resolve(registered())
        })
    )
  sync.mockImplementationOnce(async () => {
    localVersion = remoteVersion
  })
  const stop = begin()
  await vi.waitFor(() => expect(methods()).toContain('POST'))
  // A DAV write occurred after the last normal read but before registration.
  // The provider cannot send a notification for that pre-registration write.
  remoteVersion = 1
  await vi.advanceTimersByTimeAsync(1000)
  expect(sync).not.toHaveBeenCalled()
  expect(localVersion).toBe(0)
  finishRegistration()
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('listening'))
  await vi.advanceTimersByTimeAsync(750)
  expect(sync).toHaveBeenCalledExactlyOnceWith('a')
  expect(localVersion).toBe(1)
  message(JSON.stringify({ event: 'open', topic }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(sync).toHaveBeenCalledTimes(1)
  await stop()
})

it('uses only DAV for auth, renews before expiry, reconnects and cleans up after removal', async () => {
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith('listening'))
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST'])
  const [endpoint, signal] = state.listen.mock.calls[0]
  expect(state.listen.mock.calls[0]).toHaveLength(3)
  expect(endpoint).toBe(origin + '/' + topic)
  expect(requests.mock.calls[1][1].headers).toMatchObject({ Depth: '0' })
  const body = requests.mock.calls[2][1].body as string
  expect(body).toContain(endpoint + '?up=1')
  expect(body).toContain('type="p256dh"')
  expect(body).toContain('aes128gcm')
  expect(body).not.toContain('synthetic')
  expect(sync).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(750)
  expect(sync).toHaveBeenCalledExactlyOnceWith('a')
  sync.mockClear()
  disconnect()
  await vi.advanceTimersByTimeAsync(500)
  expect(status).toHaveBeenLastCalledWith('retrying')
  expect(state.listen).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(state.listen).toHaveBeenCalledTimes(2)
  message(JSON.stringify({ event: 'open', topic }))
  expect(sync).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(750)
  expect(sync).toHaveBeenCalledExactlyOnceWith('a')
  await vi.advanceTimersByTimeAsync(240000)
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST', 'POST'])
  expect(requests.mock.calls[3][1].body).toContain(endpoint)
  state.account = undefined
  await stop()
  expect(signal.aborted).toBe(true)
  expect(requests.mock.calls.at(-1)?.[0]).toBe('https://dav.invalid/push_subscription/opaque')
  expect(methods().at(-1)).toBe('DELETE')
  for (const [url, options] of requests.mock.calls) {
    expect(new URL(url).origin).toBe('https://dav.invalid')
    expect(options).toMatchObject({
      redirect: 'error',
      maxRedirections: 0,
      headers: { Authorization: expect.stringMatching(/^Basic /) },
    })
  }
  await vi.advanceTimersByTimeAsync(3600000)
  expect(state.listen).toHaveBeenCalledTimes(2)
  expect(sync).toHaveBeenCalledTimes(1)
})

it('will not delete a hostile Location', async () => {
  requests
    .mockImplementationOnce(async () => new Response(null, { headers: { DAV: 'webdav-push' } }))
    .mockImplementationOnce(async () => new Response(props, { status: 207 }))
    .mockImplementationOnce(async () => registered('https://evil.invalid/push_subscription/other'))
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith('failed'))
  await vi.advanceTimersByTimeAsync(120000)
  await stop()
  expect(status).toHaveBeenLastCalledWith('cleanupFailed')
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST'])
})

it('debounces bursts and retains one invalidation during a slow sync', async () => {
  let finish!: () => void
  sync.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const notify = invalidations(() => state.writer, sync)
  notify()
  notify()
  await vi.advanceTimersByTimeAsync(800)
  notify()
  notify()
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).toHaveBeenCalledTimes(1)
  finish()
  await vi.advanceTimersByTimeAsync(800)
  expect(sync).toHaveBeenCalledTimes(2)
  notify()
  state.writer = false
  await vi.advanceTimersByTimeAsync(800)
  expect(sync).toHaveBeenCalledTimes(2)
})

it('authenticates active messages and schedules a fresh account read after an existing poll', async () => {
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith('listening'))
  await vi.advanceTimersByTimeAsync(750)
  expect(sync).toHaveBeenCalledExactlyOnceWith('a')
  sync.mockClear()
  state.snapshot.mockClear()
  const registration = requests.mock.calls[2][1].body as string
  const send = (name: string, provider = topic) => {
    const xml = `<push-message xmlns="${ns}"><topic>${name}</topic><content-update>
    <sync-token xmlns="DAV:">ignore</sync-token><href xmlns="DAV:">https://evil.invalid</href>
    </content-update></push-message>`
    message(
      JSON.stringify({
        event: 'message',
        topic: provider,
        encoding: 'base64',
        message: encrypt(xml, registration),
      })
    )
  }
  send('other')
  send('events', 'wrong')
  message('not json')
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).not.toHaveBeenCalled()
  let finish!: () => void
  state.running = new Promise((resolve) => {
    finish = resolve
  })
  send('events')
  state.snapshot.mockImplementation(() => state.running)
  await vi.waitFor(() => expect(state.snapshot).toHaveBeenCalledWith('a'), {
    timeout: 2500,
    interval: 100,
  })
  expect(sync).not.toHaveBeenCalled()
  state.running = undefined
  finish()
  await vi.waitFor(() => expect(sync).toHaveBeenCalledWith('a'))
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST'])
  state.account = undefined
  send('events')
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).toHaveBeenCalledTimes(1)
  await stop()
})

it('stays on polling when DAV does not advertise push', async () => {
  requests.mockResolvedValueOnce(new Response(null, { headers: { DAV: '1, calendar-access' } }))
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('failed'))
  expect(methods()).toEqual(['OPTIONS'])
  expect(state.listen).not.toHaveBeenCalled()
  await stop()
})

it('backs off after failed streams without posting or exposing provider errors', async () => {
  state.listen
    .mockRejectedValueOnce(new Error('secret endpoint'))
    .mockRejectedValueOnce(new Error('secret endpoint'))
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith('retrying'))
  await vi.advanceTimersByTimeAsync(1100)
  expect(state.listen).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1500)
  expect(state.listen).toHaveBeenCalledTimes(2)
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND'])
  await vi.advanceTimersByTimeAsync(500)
  expect(state.listen).toHaveBeenCalledTimes(3)
  expect(JSON.stringify(status.mock.calls)).not.toContain('secret')
  await stop()
})

it('waits for a late POST before deleting on disable and never renews it', async () => {
  let finish!: () => void
  requests
    .mockResolvedValueOnce(new Response(null, { headers: { DAV: 'webdav-push' } }))
    .mockResolvedValueOnce(new Response(props, { status: 207 }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(registered())
        })
    )
  const stop = begin()
  await vi.waitFor(() => expect(methods()).toContain('POST'))
  const stopped = stop()
  finish()
  await stopped
  await vi.advanceTimersByTimeAsync(3600000)
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST', 'DELETE'])
  expect(status).not.toHaveBeenCalledWith('listening')
})

it('reports failed removal without leaking errors or renewing', async () => {
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('listening'))
  requests.mockRejectedValueOnce(new Error('secret Location'))
  await stop()
  expect(status).toHaveBeenLastCalledWith('cleanupFailed')
  expect(JSON.stringify(status.mock.calls)).not.toContain('secret')
  await vi.advanceTimersByTimeAsync(3600000)
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST', 'DELETE'])
})

it.each([0, 86400000])(
  'rejects invalid registration lifetime %i and removes the resource',
  async (ms) => {
    requests
      .mockResolvedValueOnce(new Response(null, { headers: { DAV: 'webdav-push' } }))
      .mockResolvedValueOnce(new Response(props, { status: 207 }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 201,
          headers: {
            Location: '/push_subscription/test',
            Expires: new Date(Date.now() + ms).toUTCString(),
          },
        })
      )
    const stop = begin()
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('failed'))
    await vi.advanceTimersByTimeAsync(600000)
    await stop()
    expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST', 'DELETE'])
    expect(status).not.toHaveBeenCalledWith('listening')
  }
)

it('removes the previous registration on rotation and the new one on stop', async () => {
  const stop = begin()
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('listening'))
  requests.mockImplementationOnce(async () => registered('/push_subscription/next'))
  await vi.advanceTimersByTimeAsync(240000)
  expect(requests.mock.calls.at(-1)?.[0]).toBe('https://dav.invalid/push_subscription/opaque')
  await stop()
  expect(requests.mock.calls.at(-1)?.[0]).toBe('https://dav.invalid/push_subscription/next')
  expect(methods()).toEqual(['OPTIONS', 'PROPFIND', 'POST', 'POST', 'DELETE', 'DELETE'])
})

it('stops without a second request if the DAV origin changes during discovery', async () => {
  requests.mockImplementationOnce(async () => {
    state.account = { ...state.account!, serverUrl: 'https://replacement.invalid' }
    return new Response(null, { headers: { DAV: 'webdav-push' } })
  })
  const stop = begin()
  await vi.waitFor(() => expect(methods()).toEqual(['OPTIONS']))
  await stop()
  expect(state.listen).not.toHaveBeenCalled()
  expect(methods()).toEqual(['OPTIONS'])
})

it('coalesces repeated hints while waiting for an existing account poll', async () => {
  let finish!: () => void
  state.running = new Promise((resolve) => {
    finish = resolve
  })
  const notify = invalidations(
    () => state.writer,
    sync,
    () => state.running
  )
  notify()
  await vi.advanceTimersByTimeAsync(800)
  notify()
  notify()
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).not.toHaveBeenCalled()
  state.running = undefined
  finish()
  await vi.advanceTimersByTimeAsync(2000)
  expect(sync).toHaveBeenCalledTimes(1)
})
