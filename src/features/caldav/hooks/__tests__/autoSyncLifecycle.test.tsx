import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useEffect } from 'react'
import { useCalendarStore } from '@/store/calendarStore'
import { useConfigStore } from '@/store/configStore'
import { useSettingsStore } from '@/store/settingsStore'
import { makeEvent } from '@/lib/__tests__/fixtures'
import { deleteRawIcs } from '@/lib/rawIcsStore'
import * as tabSession from '@/lib/tabSession'
import { CalDAVClient } from '../../client/CalDAVClient'
import { JmapClient } from '@/features/jmap/client/JmapClient'
import { JMAP_CORE, JMAP_CALENDARS, type JsonObject } from '@/features/jmap/types'
import { eventEtag } from '@/features/jmap/backend/eventData'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { CalDAVProvider } from '../CalDAVProvider'
import { useCalDAV } from '../useCalDAV'
import * as credentials from '../../client/credentials'
import * as storage from '../../sync/accountStorage'

// The provider and the real client against a synthetic server behind `fetch`.
interface Call {
  host: string
  path: string
  method: string
  body: string
}
type Answer = number | undefined | void | Promise<number | void>

let calls: Call[]
let answer: (call: Call) => Answer
let components: string[]
let api: ReturnType<typeof useCalDAV>
let accountNumber = 0
let eventNumber = 0
const initialConfig = useConfigStore.getState()

const item = (path: string, props: string): string =>
  `<d:response><d:href>${path}</d:href><d:propstat><d:prop>${props}</d:prop>
   <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`

const eventIcs = (uid: string): string =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//test//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTAMP:20310101T000000Z',
    'DTSTART:20310115T100000Z',
    'DTEND:20310115T110000Z',
    `SUMMARY:${uid}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')

function respond({ host, path, method, body }: Call): string {
  if (method === 'REPORT') {
    if (body.includes('sync-collection')) return '<d:sync-token>next</d:sync-token>'
    if (!body.includes('multiget') && !body.includes('VEVENT')) return ''
    return item(
      `${path}event.ics`,
      `<d:getetag>"1"</d:getetag><c:calendar-data><![CDATA[${eventIcs(`${host}-event`)}]]></c:calendar-data>`
    )
  }
  if (path === '/home/' || path === '/home/a/') {
    return item(
      '/home/a/',
      `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
       <d:displayname>First</d:displayname><d:owner/>
       <c:supported-calendar-component-set>${components
         .map((name) => `<c:comp name="${name}"/>`)
         .join('')}</c:supported-calendar-component-set>`
    )
  }
  return item(
    path,
    `<d:resourcetype/><d:current-user-principal><d:href>/people/me/</d:href></d:current-user-principal>
     <c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>`
  )
}

async function serve(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const call: Call = {
    host: url.hostname,
    path: url.pathname,
    method: init.method ?? 'GET',
    body: String(init.body ?? ''),
  }
  calls.push(call)
  const status = await answer(call)
  if (status) return new Response(null, { status })
  if (call.path.startsWith('/.well-known/')) return new Response(null, { status: 404 })
  if (call.method === 'PUT' || call.method === 'DELETE') return new Response(null, { status: 204 })
  if (call.method !== 'PROPFIND' && call.method !== 'REPORT') {
    return new Response(null, { status: 404 })
  }
  return new Response(
    `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${respond(call)}</d:multistatus>`,
    { status: 207, headers: { 'Content-Type': 'application/xml' } }
  )
}

interface Account {
  id: string
  host: string
  credentialId: string
}

function addAccount(): Account {
  // Rejections are kept for the page's lifetime, so never reuse a sign-in.
  const host = `lifecycle${++accountNumber}.test`
  const serverUrl = `https://${host}/`
  const credentialId = `lifecycle-credential-${accountNumber}`
  const account = storage.saveAccount({
    name: host,
    serverUrl,
    username: 'me',
    credentialId,
    proxyUrl: null,
  })
  const stored = JSON.parse(localStorage.getItem('calino_caldav_credentials') ?? '[]')
  localStorage.setItem(
    'calino_caldav_credentials',
    JSON.stringify([...stored, { id: credentialId, serverUrl, username: 'me', password: 'old' }])
  )
  return { id: account.id, host, credentialId }
}

function Capture(): null {
  const caldav = useCalDAV()
  useEffect(() => {
    api = caldav
  }, [caldav])
  return null
}

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function mount(): Promise<void> {
  render(
    <CalDAVProvider>
      <Capture />
    </CalDAVProvider>
  )
  await act(() => settle())
}

const message = (run: Promise<void>): Promise<string | null> =>
  run.then(
    () => null,
    (error: Error) => error.message
  )

async function inAct<T>(run: () => Promise<T>): Promise<T> {
  let result!: T
  await act(async () => {
    result = await run()
  })
  return result
}

const startAutomatic = (ids: string[], active = (): boolean => true): Promise<string | null> =>
  message(api.syncAll({ active, accountIds: ids }))
const automatic = (...ids: string[]): Promise<string | null> => inAct(() => startAutomatic(ids))
const manual = (...ids: string[]): Promise<string | null> =>
  inAct(() => message(api.syncAll({ accountIds: ids })))

const sent = (host: string): Call[] => calls.filter((call) => call.host === host)
const writes = (): Call[] => calls.filter((c) => c.method === 'PUT' || c.method === 'DELETE')
const isHomeListing = (call: Call): boolean => call.path === '/home/' && call.method === 'PROPFIND'
// A sync lists the home for calendars, subscriptions and owners. Only the first
// of these asks for the calendar order, and every sync sends it once.
const isSyncStart = (call: Call): boolean =>
  isHomeListing(call) && call.body.includes('calendar-order')

function gate(): { open: () => void; wait: Promise<void> } {
  let open!: () => void
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, wait }
}

function queue(account: Account, title = 'queued'): string {
  const calendarId = storage.getCalendarsByAccountId(account.id)[0].id
  // The queue keeps one entry per event, so every event needs its own id.
  const event = makeEvent({ id: `queued-${++eventNumber}`, calendarId, title })
  storage.addPendingChange({
    calendarId,
    eventId: event.id,
    type: 'create',
    data: JSON.stringify(event),
  })
  return event.id
}

beforeEach(() => {
  const data = new Map<string, string>()
  vi.mocked(localStorage.getItem).mockImplementation((key) => data.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    data.set(key, value)
  })
  calls = []
  answer = () => undefined
  components = ['VEVENT']
  // With contacts on, mounting does not probe for address books.
  useSettingsStore.setState({ autoSyncMinutes: 0, contactsEnabled: true })
  useCalendarStore.setState({ events: [], calendars: [] })
  vi.stubGlobal('fetch', serve)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useConfigStore.setState(initialConfig)
})

const lock = (): void =>
  useConfigStore.setState({ isUnlocked: false, hasPreconfiguredAccounts: true })

describe('fetch-only polling and explicit or independent replay', () => {
  it('sends nothing for another account after the profile was locked', async () => {
    const a = addAccount()
    const b = addAccount()
    await mount()
    expect(await manual(a.id, b.id)).toBeNull()
    queue(b)
    const queued = storage.getPendingChanges()
    const entered = gate()
    const resume = gate()
    answer = async (call) => {
      if (call.host !== a.host || call.method !== 'REPORT') return
      entered.open()
      await resume.wait
    }
    calls = []
    const result = await inAct(async () => {
      const running = startAutomatic([a.id, b.id])
      await entered.wait
      lock()
      resume.open()
      return running
    })
    expect(result).toContain('cancelled')
    expect(sent(b.host)).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('never looks up a queued credential on a poll and checks access after a manual lookup', async () => {
    const a = addAccount()
    const b = addAccount()
    await mount()
    await manual(a.id, b.id)
    queue(b)
    const queued = storage.getPendingChanges()
    let active = true
    const original = credentials.getCredentialById
    vi.spyOn(credentials, 'getCredentialById').mockImplementation(async (id) => {
      const credential = await original(id)
      if (id === b.credentialId) {
        active = false
        lock()
      }
      return credential
    })
    calls = []
    await automatic(a.id)
    expect(active).toBe(true)
    expect(storage.getPendingChanges()).toEqual(queued)
    await manual(a.id)
    expect(active).toBe(false)
    expect(sent(b.host)).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('lets a sent write finish but does not send the next one', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a, 'first')
    const second = queue(a, 'second')
    answer = (call) => {
      if (call.method === 'PUT') {
        lock()
        window.dispatchEvent(new Event('online'))
      }
    }
    calls = []
    await manual(a.id)
    expect(writes()).toHaveLength(1)
    expect(storage.getPendingChanges().map((change) => change.eventId)).toEqual([second])
    expect(storage.getPendingChanges()[0].retryCount).toBe(0)
  })

  it('does not write after the read that precedes an update', async () => {
    const a = addAccount()
    const b = addAccount()
    await mount()
    await manual(a.id, b.id)
    const calendarId = storage.getCalendarsByAccountId(b.id)[0].id
    const event = useCalendarStore.getState().events.find((e) => e.calendarId === calendarId)!
    storage.addPendingChange({
      calendarId,
      eventId: event.id,
      type: 'update',
      data: JSON.stringify({ ...event, title: 'edited' }),
    })
    const queued = storage.getPendingChanges()
    // Without the cached original, the resource is read before it is written.
    await deleteRawIcs(event.resourceHref!).catch(() => {})
    let active = true
    answer = (call) => {
      if (call.host === b.host && call.body.includes('multiget')) {
        active = false
        lock()
      }
    }
    calls = []
    await automatic(a.id)
    expect(active).toBe(true)
    expect(storage.getPendingChanges()).toEqual(queued)
    await manual(a.id)
    expect(active).toBe(false)
    expect(writes()).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it.each(['lock', 'remove', 'replace', 'rotate', 'proxy', 'failed lookup'])(
    'checks a cold queue entry after discovery (%s)',
    async (mode) => {
      const a = addAccount()
      const b = addAccount()
      await mount()
      // Never synced on this page, so the client still has to list calendars.
      storage.saveCalendar({
        id: `${b.host}-calendar`,
        accountId: b.id,
        url: `https://${b.host}/home/a/`,
        name: 'First',
        color: '#4285f4',
        ctag: null,
        syncToken: null,
        isVisible: true,
        isDefault: false,
      })
      const eventId = queue(b)
      const queued = storage.getPendingChanges()
      let hit = false
      answer = async (call) => {
        if (hit || call.host !== b.host || !isHomeListing(call)) return
        hit = true
        if (mode === 'remove') await api.removeAccount(b.id)
        else if (mode === 'replace')
          storage.addPendingChange({
            calendarId: queued[0].calendarId,
            eventId,
            type: 'update',
            data: JSON.stringify(makeEvent({ id: eventId, title: 'replacement' })),
          })
        else if (mode === 'rotate')
          await credentials.updateCredential(b.credentialId, { password: 'new' })
        else if (mode === 'proxy') storage.updateAccount(b.id, { proxyUrl: 'https://proxy.test/' })
        else {
          lock()
          if (mode === 'failed lookup') return 503
        }
      }
      await automatic(a.id)
      expect(sent(b.host)).toEqual([])
      expect(storage.getPendingChanges()).toEqual(queued)
      await manual(a.id)
      expect(hit).toBe(true)
      expect(writes()).toHaveLength(0)
      if (mode === 'remove') expect(storage.getPendingChanges()).toEqual([])
      else if (mode === 'replace')
        expect(storage.getPendingChanges()[0].data).toContain('replacement')
      else expect(storage.getPendingChanges()).toEqual(queued)
    }
  )

  it('checks access after even a cached DAV lookup', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a)
    const queued = storage.getPendingChanges()
    const original = CalDAVClient.prototype.createEvent
    const create = vi.spyOn(CalDAVClient.prototype, 'createEvent').mockImplementation(function (
      this: CalDAVClient,
      ...args
    ) {
      queueMicrotask(lock)
      return original.apply(this, args)
    })
    await automatic(a.id)
    expect(create).not.toHaveBeenCalled()
    await manual(a.id)
    expect(create).toHaveBeenCalledOnce()
    expect(writes()).toEqual([])
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('never polls a queued JMAP delete and stops a manual delete locked during get', async () => {
    const a = addAccount()
    const b = addAccount()
    await mount()
    await manual(a.id, b.id)
    storage.updateAccount(b.id, { protocol: 'jmap' })
    const cal = storage.getCalendarsByAccountId(b.id)[0]
    const url = 'https://' + b.host + '/.jmap/ac/cal/'
    storage.updateCalendar(cal.id, { url })
    storage.addPendingChange({
      calendarId: cal.id,
      eventId: 'x',
      type: 'delete-href',
      data: JSON.stringify({ href: url + 'x', etag: '', memberIds: ['x'] }),
    })
    const queued = storage.getPendingChanges()
    const connect = vi.spyOn(JmapClient.prototype, 'connect').mockResolvedValue(undefined)
    vi.spyOn(JmapClient.prototype, 'accountId', 'get').mockReturnValue('ac')
    const methods: string[] = []
    vi.spyOn(JmapClient.prototype, 'call').mockImplementation(async ([[method]]) => {
      methods.push(method)
      lock()
      return {
        methodResponses: [[method, { list: [{ id: 'x', calendarIds: { cal: true } }] }, 'backend']],
        sessionState: 's',
      }
    })
    await automatic(a.id)
    expect(connect).not.toHaveBeenCalled()
    expect(storage.getPendingChanges()).toEqual(queued)
    await manual(a.id)
    expect(methods).toEqual(['CalendarEvent/get'])
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('leaves a paused source move queued, then finishes a manual move after lock', async () => {
    const a = addAccount()
    const b = addAccount()
    await mount()
    await manual(a.id, b.id)
    answer = (c) => (c.host === b.host && isHomeListing(c) ? 401 : undefined)
    expect(await automatic(b.id)).toBeTruthy()
    const target = storage.getCalendarsByAccountId(a.id)[0]
    const source = storage.getCalendarsByAccountId(b.id)[0]
    const ev = makeEvent({ calendarId: target.id, id: 'x' })
    storage.addPendingChange({
      calendarId: target.id,
      eventId: 'x',
      type: 'move',
      data: JSON.stringify({
        events: [ev],
        sourceCalendarId: source.id,
        sourceHref: source.url + 'x.ics',
        sourceEtag: '"1"',
      }),
    })
    const queued = storage.getPendingChanges()
    calls = []
    await automatic(a.id)
    expect(sent(b.host)).toEqual([])
    expect(writes()).toEqual([])
    expect(storage.getPendingChanges()).toEqual(queued)
    answer = (c) => {
      if (c.method === 'PUT') lock()
    }
    await manual(a.id)
    expect(writes().map((c) => c.method)).toEqual(['PUT', 'DELETE'])
    expect(storage.getPendingChanges()).toEqual([])
  })

  it('allows online retry while unlocked and blocks it while locked', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a)
    queue(a)
    answer = (c) => {
      if (c.method === 'PUT') lock()
    }
    await inAct(async () => {
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(storage.getPendingChanges()).toHaveLength(1))
      window.dispatchEvent(new Event('online'))
      await settle()
    })
    expect(writes()).toHaveLength(1)
    expect(storage.getPendingChanges()).toHaveLength(1)
  })

  it('fetches without draining the queue until manual sync', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a)
    const queued = storage.getPendingChanges()
    calls = []
    expect(await automatic(a.id)).toBeNull()
    expect(sent(a.host).some(isSyncStart)).toBe(true)
    expect(writes()).toEqual([])
    expect(storage.getPendingChanges()).toEqual(queued)
    expect(await manual(a.id)).toBeNull()
    expect(writes()).toHaveLength(1)
    expect(storage.getPendingChanges()).toEqual([])
  })

  it('blocks manual and independent work when writer access is lost', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a)
    const queued = storage.getPendingChanges()
    calls = []
    vi.spyOn(tabSession, 'isWriter').mockReturnValue(false)
    window.dispatchEvent(new Event('online'))
    expect(await manual(a.id)).toContain('cancelled')
    expect(await inAct(() => message(api.syncAccount(a.id)))).toContain('cancelled')
    await settle()
    expect(calls).toEqual([])
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('lets online retry run independently during a poll', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a)
    const entered = gate()
    const resume = gate()
    answer = async (call) => {
      if (!isSyncStart(call)) return
      entered.open()
      await resume.wait
    }
    await inAct(async () => {
      const poll = startAutomatic([a.id])
      await entered.wait
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(storage.getPendingChanges()).toEqual([]))
      resume.open()
      await poll
    })
    expect(writes()).toHaveLength(1)
  })

  it('keeps the independent 30 second retry', async () => {
    const a = addAccount()
    const setInterval = vi.spyOn(globalThis, 'setInterval')
    await mount()
    await manual(a.id)
    queue(a)
    const retry = setInterval.mock.calls.find(([, delay]) => delay === 30_000)?.[0] as () => void
    calls = []
    await act(async () => {
      retry()
      await vi.waitFor(() => expect(storage.getPendingChanges()).toHaveLength(0))
    })
    expect(writes()).toHaveLength(1)
  })
})

describe('a manual request that joins after an automatic sync stopped early', () => {
  type Join = (id: string) => Promise<void>
  const joins: [string, Join][] = [
    ['syncAll', (id) => api.syncAll({ accountIds: [id] })],
    ['syncAccount', (id) => api.syncAccount(id)],
  ]

  async function refuseOnce(
    join: Join,
    prepare: (a: Account, b: Account, joinNow: () => void) => void
  ): Promise<void> {
    const a = addAccount()
    const b = addAccount()
    await mount()
    expect(await automatic(a.id, b.id)).toBeNull()
    calls = []
    let refused = false
    let joined: Promise<string | null> | undefined
    answer = (call) => {
      if (call.host !== a.host || !isHomeListing(call) || refused) return
      refused = true
      return 401
    }
    prepare(a, b, () => {
      if (refused) joined ??= message(join(a.id))
    })
    await inAct(async () => {
      await startAutomatic([a.id, b.id])
      expect(joined).toBeDefined()
      expect(await joined).toBeNull()
    })
    // The refused listing, and the one of the manual sync.
    const starts = sent(a.host).filter(isSyncStart)
    expect(starts).toHaveLength(2)
    if (writes().length) {
      expect(writes()).toHaveLength(1)
      expect(calls.indexOf(writes()[0])).toBeGreaterThan(calls.indexOf(starts[1]))
    }
    calls = []
    expect(await automatic(a.id)).toBeNull()
    expect(sent(a.host).filter(isSyncStart)).toHaveLength(1)
  }

  it.each(joins)(
    'replays once when joined at the stopped idle transition (%s)',
    async (_name, join) => {
      let unsubscribe!: () => void
      await refuseOnce(join, (_a, b, joinNow) => {
        queue(b)
        unsubscribe = useCalDAVSyncStore.subscribe((state) => {
          if (state.status === 'idle') joinNow()
        })
      })
      unsubscribe()
      expect(storage.getPendingChanges()).toEqual([])
    }
  )

  it.each(joins)('cancels a stopped retry on lock (%s)', async (_name, join) => {
    const a = addAccount()
    await mount()
    await automatic(a.id)
    queue(a)
    const queued = storage.getPendingChanges()
    calls = []
    answer = (c) => (isHomeListing(c) ? 401 : undefined)
    let joined: Promise<string | null> | undefined
    const unsubscribe = useCalDAVSyncStore.subscribe((state) => {
      if (state.status !== 'idle' || joined) return
      joined = message(join(a.id))
      lock()
    })
    await inAct(async () => {
      await startAutomatic([a.id])
      expect(await joined).toContain('cancelled')
    })
    unsubscribe()
    expect(sent(a.host).filter(isSyncStart)).toHaveLength(1)
    expect(writes()).toEqual([])
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('recovers while the failure is being handled', async () => {
    await refuseOnce(joins[0][1], (_a, _b, joinNow) => {
      vi.mocked(console.warn).mockImplementation((text) => {
        if (String(text).includes('Sync failed for account')) joinNow()
      })
    })
  })

  it('recovers while the next account is being checked', async () => {
    await refuseOnce(joins[0][1], (_a, b, joinNow) => {
      const original = credentials.getCredentialById
      vi.spyOn(credentials, 'getCredentialById').mockImplementation((id) => {
        if (id === b.credentialId) joinNow()
        return original(id)
      })
    })
  })

  it('shares the running sync when it joins before the refusal', async () => {
    const a = addAccount()
    await mount()
    await automatic(a.id)
    let joined: Promise<string | null> | undefined
    answer = (call) => {
      if (!isHomeListing(call)) return
      joined ??= message(api.syncAll({ accountIds: [a.id] }))
      return 401
    }
    calls = []
    await inAct(async () => {
      await startAutomatic([a.id])
      await joined
    })
    expect(joined).toBeDefined()
    expect(sent(a.host).filter(isHomeListing)).toHaveLength(1)
    expect(sent(a.host).some((call) => call.method === 'REPORT')).toBe(true)
  })
})

describe('starting an automatic sync', () => {
  /** Hold one request of a running task and let the timer become due. */
  async function dueWhile(
    isHeld: (call: Call) => boolean,
    start: (b: Account) => Promise<unknown>
  ): Promise<void> {
    vi.useFakeTimers({ toFake: ['Date'] })
    const a = addAccount()
    const b = addAccount()
    useConfigStore.setState({ configLoaded: true, runtimeConfigFailed: false })
    useSettingsStore.setState({ autoSyncMinutes: 5 })
    await mount()
    await manual(a.id, b.id)
    queue(b)
    const entered = gate()
    const resume = gate()
    answer = async (call) => {
      if (call.host !== b.host || !isHeld(call)) return
      entered.open()
      await resume.wait
    }
    let task!: Promise<unknown>
    await act(async () => {
      task = start(b)
      await entered.wait
    })
    // React has shown idle by now, although the work has not settled.
    expect(api.syncState.status).toBe('idle')
    calls = []
    await act(async () => {
      vi.setSystemTime(Date.now() + 301_000)
      window.dispatchEvent(new Event('focus'))
      await settle(50)
    })
    expect(calls).toEqual([])
    await act(async () => {
      resume.open()
      await task
      await settle(50)
    })
  }

  it('waits for the queue replay of a manual sync', async () => {
    await dueWhile(
      (call) => call.method === 'PUT',
      (b) => api.syncAccount(b.id)
    )
  })

  it('waits for the settings pull of a manual sync', async () => {
    const pulled = vi.fn()
    const settingsSync = await import('@/lib/settingsSync')
    vi.spyOn(settingsSync, 'getPrimaryAccountId').mockImplementation(
      () => storage.getAllAccounts().at(-1)?.id ?? null
    )
    let synced = false
    await dueWhile(
      (call) => {
        if (call.method === 'REPORT') synced = true
        // The first listing after the calendar was read belongs to the pull.
        const isPull = synced && call.method === 'PROPFIND'
        if (isPull) pulled()
        return isPull
      },
      (b) => api.syncAccount(b.id)
    )
    expect(pulled).toHaveBeenCalled()
  })

  it('waits for an independent queue replay', async () => {
    await dueWhile(
      (call) => call.method === 'PUT',
      async () => window.dispatchEvent(new Event('online'))
    )
  })

  it('still shares one sync between explicit requests', async () => {
    const a = addAccount()
    await mount()
    calls = []
    await inAct(() => Promise.all([api.syncAccount(a.id), api.syncAccount(a.id)]))
    expect(sent(a.host).filter(isSyncStart)).toHaveLength(1)
  })
})

describe('an incomplete manual sync', () => {
  const titles = (): string[] => useCalendarStore.getState().events.map((event) => event.title)

  it('reports that polling stays paused and keeps the data it received', async () => {
    components = ['VEVENT', 'VTODO']
    const a = addAccount()
    await mount()
    answer = (call) => (isHomeListing(call) ? 401 : undefined)
    await automatic(a.id)
    answer = (call) => (call.method === 'REPORT' && call.body.includes('VTODO') ? 503 : undefined)
    expect(await manual(a.id)).toContain('stays paused')
    expect(titles()).toEqual([`${a.host}-event`])
    calls = []
    expect(await automatic(a.id)).toContain('401')
    expect(calls).toHaveLength(0)

    answer = () => undefined
    expect(await manual(a.id)).toBeNull()
    expect(await automatic(a.id)).toBeNull()
  })

  it('reports it for a single account as well', async () => {
    const a = addAccount()
    await mount()
    await automatic(a.id)
    answer = (call) => (isHomeListing(call) ? 401 : undefined)
    await automatic(a.id)
    expect(await inAct(() => message(api.syncAccount(a.id)))).toContain('stays paused')
  })

  it('reports a first manual 401 even when cached collections still yield data', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    useCalendarStore.setState({ events: [] })
    answer = (c) => (isHomeListing(c) ? 401 : undefined)
    expect(await manual(a.id)).toContain('stays paused')
    expect(titles()).toContain(a.host + '-event')
    calls = []
    expect(await automatic(a.id)).toContain('401')
    expect(calls).toEqual([])
  })

  it('still succeeds on a transient listing failure when polling was not paused', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    answer = (call) => (isHomeListing(call) ? 503 : undefined)
    expect(await manual(a.id)).toBeNull()
  })
})

// Independent request-dispatch regressions; use the real DAV/JMAP clients.
it.each(['lock', 'replace'])('DAV post guard %s', async (mode) => {
  const a = addAccount()
  await mount()
  await manual(a.id)
  const id = queue(a, 'original-body')
  const calendarId = storage.getCalendarsByAccountId(a.id)[0].id
  const orig = CalDAVClient.prototype.createEvent
  let changed = false,
    after = false
  vi.spyOn(CalDAVClient.prototype, 'createEvent').mockImplementation(function (this: CalDAVClient, ...args) {
    const result = orig.apply(this, args)
    queueMicrotask(() => {
      changed = true
      if (mode === 'lock') lock()
      else
        storage.addPendingChange({
          calendarId,
          eventId: id,
          type: 'update',
          data: JSON.stringify(makeEvent({ calendarId, id, title: 'replacement' })),
        })
    })
    return result
  })
  answer = (c) => {
    if (c.method === 'PUT') after = changed
  }
  calls = []
  await automatic(a.id)
  expect(changed).toBe(false)
  await manual(a.id)
  expect(changed).toBe(true)
  console.info(mode, after, writes().length, storage.getPendingChanges().length)
  expect(writes()).toHaveLength(0)
})
it.each(['get', 'retry', 'success', 'move-retry', 'move-retry-open'])(
  'JMAP HTTP %s',
  async (mode) => {
    const a = addAccount(),
      b = addAccount()
    await mount()
    await manual(a.id, b.id)
    storage.updateAccount(b.id, { protocol: 'jmap' })
    const cal = storage.getCalendarsByAccountId(b.id)[0]
    const url = 'https://' + b.host + '/.jmap/ac/cal/'
    storage.updateCalendar(cal.id, { url })
    const previous: JsonObject = {
      id: 'x',
      uid: 'x',
      '@type': 'Event',
      title: 'old',
      start: '2031-02-01T10:00:00',
      duration: 'PT1H',
      calendarIds: mode.startsWith('move') ? { src: true } : { cal: true },
      participants: {
        p: { name: 'p', email: 'p@example.test', sendTo: { imip: 'mailto:p@example.test' } },
      },
    }
    if (mode.startsWith('move')) {
      const target = { ...cal, id: 'src', url: url.replace('cal/', 'src/') }
      storage.saveCalendar(target)
      const ev = makeEvent({ calendarId: cal.id, id: 'x', title: 'new-title' })
      storage.addPendingChange({
        calendarId: cal.id,
        eventId: 'x',
        type: 'move',
        data: JSON.stringify({
          events: [ev],
          sourceCalendarId: target.id,
          sourceHref: target.url + 'x',
          sourceEtag: eventEtag(previous),
        }),
      })
    } else
      storage.addPendingChange({
        calendarId: cal.id,
        eventId: 'x',
        type: 'delete-href',
        data: JSON.stringify({ href: url + 'x', etag: '', memberIds: ['x'] }),
      })
    const methods: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (!String(input).includes(b.host)) return serve(input, init)
      if (init.method === 'GET')
        return Response.json({
          state: 's',
          username: 'me',
          apiUrl: '/api',
          uploadUrl: '/upload',
          downloadUrl: '/download',
          eventSourceUrl: '/events',
          capabilities: { [JMAP_CORE]: {}, [JMAP_CALENDARS]: {} },
          primaryAccounts: { [JMAP_CALENDARS]: 'ac' },
          accounts: {
            ac: {
              name: 'me',
              isPersonal: true,
              isReadOnly: false,
              accountCapabilities: { [JMAP_CALENDARS]: {} },
            },
          },
        })
      const [[m, args, id]] = JSON.parse(String(init.body)).methodCalls
      methods.push(m)
      console.info(
        m,
        args.sendSchedulingMessages,
        useConfigStore.getState().hasPreconfiguredAccounts
      )
      const get = m.endsWith('/get')
      if (get && mode === 'get') lock()
      const retry = mode.includes('retry') && args.sendSchedulingMessages
      if (retry) {
        await settle()
        if (!mode.endsWith('open')) lock()
      }
      if (!get && !retry && mode.startsWith('move')) previous.calendarIds = { cal: true }
      const data = get ? { list: [previous] } : { destroyed: ['x'], updated: { x: null } }
      return Response.json({
        sessionState: 's',
        methodResponses: [[retry ? 'error' : m, retry ? { type: 'invalidArguments' } : data, id]],
      })
    })
    await automatic(a.id)
    expect(methods).toEqual([])
    await manual(a.id)
    console.info(mode, methods, storage.getPendingChanges().length)
    expect(methods).toEqual(
      mode.endsWith('open')
        ? ['CalendarEvent/get', 'CalendarEvent/set', 'CalendarEvent/set', 'CalendarEvent/get']
        : mode === 'get'
          ? ['CalendarEvent/get']
          : ['CalendarEvent/get', 'CalendarEvent/set']
    )
    expect(storage.getPendingChanges()).toHaveLength(
      mode === 'success' || mode.endsWith('open') ? 0 : 1
    )
  }
)
