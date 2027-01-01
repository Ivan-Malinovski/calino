import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useEffect } from 'react'
import { useCalendarStore } from '@/store/calendarStore'
import { useConfigStore } from '@/store/configStore'
import { useSettingsStore } from '@/store/settingsStore'
import { makeEvent } from '@/lib/__tests__/fixtures'
import { deleteRawIcs } from '@/lib/rawIcsStore'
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

describe('queue replay at the end of an automatic sync', () => {
  const lock = (): void =>
    useConfigStore.setState({ isUnlocked: false, hasPreconfiguredAccounts: true })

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

  it('stops when the attempt ends while the credential is read', async () => {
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
      if (id === b.credentialId) active = false
      return credential
    })
    calls = []
    await inAct(() => startAutomatic([a.id], () => active))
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
    let active = true
    answer = (call) => {
      if (call.method === 'PUT') active = false
    }
    calls = []
    await inAct(() => startAutomatic([a.id], () => active))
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
      if (call.host === b.host && call.body.includes('multiget')) active = false
    }
    calls = []
    await inAct(() => startAutomatic([a.id], () => active))
    expect(active).toBe(false)
    expect(writes()).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('does not write after the calendar lookup of a new connection', async () => {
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
    queue(b)
    const queued = storage.getPendingChanges()
    let active = true
    answer = (call) => {
      if (call.host === b.host && isHomeListing(call)) active = false
    }
    await inAct(() => startAutomatic([a.id], () => active))
    expect(active).toBe(false)
    expect(writes()).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })

  it('leaves the rest to an independent replay that arrives meanwhile', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    queue(a, 'first')
    queue(a, 'second')
    let active = true
    answer = (call) => {
      if (call.method !== 'PUT' || !active) return
      active = false
      window.dispatchEvent(new Event('online'))
    }
    calls = []
    await inAct(() => startAutomatic([a.id], () => active))
    expect(writes()).toHaveLength(2)
    expect(storage.getPendingChanges()).toHaveLength(0)
  })

  it('still replays for an active automatic sync and for a manual one', async () => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    for (const run of [automatic, manual]) {
      queue(a)
      calls = []
      expect(await run(a.id)).toBeNull()
      expect(writes()).toHaveLength(1)
      expect(storage.getPendingChanges()).toHaveLength(0)
    }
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
    expect(sent(a.host).filter(isSyncStart)).toHaveLength(2)
    calls = []
    expect(await automatic(a.id)).toBeNull()
    expect(sent(a.host).filter(isSyncStart)).toHaveLength(1)
  }

  it.each(joins)('recovers while its own queued edit is checked (%s)', async (_name, join) => {
    await refuseOnce(join, (a, _b, joinNow) => {
      queue(a)
      const original = credentials.getCredentialById
      vi.spyOn(credentials, 'getCredentialById').mockImplementation((id) => {
        if (id === a.credentialId) joinNow()
        return original(id)
      })
    })
    expect(storage.getPendingChanges()).toHaveLength(0)
  })

  it.each(joins)('recovers during cleanup (%s)', async (_name, join) => {
    await refuseOnce(join, (_a, b, joinNow) => {
      queue(b)
      const respondBefore = answer
      answer = (call) => {
        if (call.method === 'PUT') joinNow()
        return respondBefore(call)
      }
    })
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

  it.each([401, 503])('still succeeds when polling was not paused (%i)', async (status) => {
    const a = addAccount()
    await mount()
    await manual(a.id)
    answer = (call) => (isHomeListing(call) ? status : undefined)
    expect(await manual(a.id)).toBeNull()
  })
})
