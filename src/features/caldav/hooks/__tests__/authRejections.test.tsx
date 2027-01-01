import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useEffect } from 'react'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { makeEvent } from '@/lib/__tests__/fixtures'
import { CalDAVProvider } from '../CalDAVProvider'
import { useCalDAV } from '../useCalDAV'
import { updateCredential } from '../../client/credentials'
import { createCalDAVClient } from '../../client/CalDAVClient'
import {
  MAX_REJECTIONS,
  clearRejection,
  isRejected,
  noteRejection,
  rejectionCount,
  signInKey,
} from '../../client/authRejections'
import * as storage from '../../sync/accountStorage'

// The real client, tsdav included, against a synthetic server behind `fetch`.
const PROXY = 'https://proxy.test'

interface Call {
  host: string
  path: string
  method: string
  body: string
  password: string
  proxied: boolean
}

type Answer = number | undefined | Promise<number | undefined>

let calls: Call[]
let answer: (call: Call) => Answer
let components: string[]
let calendarNames: Record<string, string>
let api: ReturnType<typeof useCalDAV>
let accountNumber = 0

const item = (path: string, props: string): string =>
  `<d:response><d:href>${path}</d:href><d:propstat><d:prop>${props}</d:prop>
   <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`

function calendarItem(path: string): string {
  const owner =
    path === '/home/b/' ? '<d:owner><d:href>/people/other/</d:href></d:owner>' : '<d:owner/>'
  return item(
    path,
    `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
     <d:displayname>${calendarNames[path]}</d:displayname>${owner}
     <c:supported-calendar-component-set>${components
       .map((name) => `<c:comp name="${name}"/>`)
       .join('')}</c:supported-calendar-component-set>`
  )
}

function respond({ host, path, method, body }: Call): string {
  if (method === 'REPORT') {
    if (body.includes('sync-collection')) return '<d:sync-token>next</d:sync-token>'
    if (!body.includes('multiget') && !body.includes('VEVENT')) return ''
    const uid = `${host}${path.replaceAll('/', '-')}event`
    return item(
      `${path}event.ics`,
      `<d:getetag>"1"</d:getetag><c:calendar-data><![CDATA[${[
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
      ].join('\r\n')}]]></c:calendar-data>`
    )
  }
  if (path === '/home/') return Object.keys(calendarNames).map(calendarItem).join('')
  if (path in calendarNames) return calendarItem(path)
  return item(
    path,
    `<d:resourcetype/><d:current-user-principal><d:href>/people/me/</d:href></d:current-user-principal>
     <c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>`
  )
}

async function serve(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const requested = input instanceof Request ? input.url : String(input)
  const proxied = requested.startsWith(PROXY)
  const url = new URL(
    proxied ? decodeURIComponent(requested.slice(PROXY.length).replace(/^\//, '')) : requested
  )
  const authorization = new Headers(init.headers).get('Authorization') ?? ''
  const call: Call = {
    host: url.hostname,
    path: url.pathname,
    method: init.method ?? 'GET',
    body: String(init.body ?? ''),
    password: atob(authorization.replace('Basic ', '')).split(':')[1] ?? '',
    proxied,
  }
  calls.push(call)
  const status = await answer(call)
  if (status) return new Response(null, { status })
  if (call.path.startsWith('/.well-known/')) return new Response(null, { status: 404 })
  if (call.method === 'PUT') return new Response(null, { status: 204 })
  if (call.method !== 'PROPFIND' && call.method !== 'REPORT') {
    return new Response(null, { status: 404 })
  }
  return new Response(
    `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${respond(call)}</d:multistatus>`,
    { status: 207, headers: { 'Content-Type': 'application/xml' } }
  )
}

function addAccount(proxyUrl: string | null = null): {
  id: string
  host: string
  credentialId: string
} {
  // Rejections are kept for the page's lifetime, so never reuse a sign-in.
  const host = `dav${++accountNumber}.test`
  const serverUrl = `https://${host}/`
  const credentialId = `credential-${accountNumber}`
  const account = storage.saveAccount({
    name: host,
    serverUrl,
    username: 'me',
    credentialId,
    proxyUrl,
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

async function mount(): Promise<void> {
  render(
    <CalDAVProvider>
      <Capture />
    </CalDAVProvider>
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

/** Run a sync and return its error message, or null when it succeeded. */
async function outcome(run: () => Promise<void>): Promise<string | null> {
  let result: string | null = null
  await act(async () => {
    result = await run().then(
      () => null,
      (error: Error) => error.message
    )
  })
  return result
}

const automatic = (...accountIds: string[]): Promise<string | null> =>
  outcome(() => api.syncAll({ active: () => true, accountIds }))
const manual = (...accountIds: string[]): Promise<string | null> =>
  outcome(() => api.syncAll({ accountIds }))

const sent = (host: string): Call[] => calls.filter((call) => call.host === host)
const titles = (): string[] => useCalendarStore.getState().events.map((event) => event.title)
const isHomeListing = (call: Call): boolean => call.path === '/home/' && call.method === 'PROPFIND'

beforeEach(() => {
  const data = new Map<string, string>()
  vi.mocked(localStorage.getItem).mockImplementation((key) => data.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    data.set(key, value)
  })
  calls = []
  answer = () => undefined
  components = ['VEVENT']
  calendarNames = { '/home/a/': 'First', '/home/b/': 'Second' }
  // With contacts on, mounting does not probe for address books.
  useSettingsStore.setState({ autoSyncMinutes: 0, contactsEnabled: true })
  useCalendarStore.setState({ events: [], calendars: [] })
  vi.stubGlobal('fetch', serve)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('automatic sync after a 401', () => {
  it.each([null, PROXY])('pauses after a refused calendar listing (proxy: %s)', async (proxy) => {
    const { id, host } = addAccount(proxy)
    await mount()
    expect(await automatic(id)).toBeNull()
    const calendars = storage.getCalendarsByAccountId(id)
    expect(calendars).toHaveLength(2)

    calls = []
    answer = (call) => (isHomeListing(call) ? 401 : undefined)
    expect(await automatic(id)).toContain('401')
    // Nothing else is sent once the listing was refused.
    expect(sent(host)).toHaveLength(1)
    expect(sent(host)[0].proxied).toBe(proxy !== null)
    expect(storage.getCalendarsByAccountId(id)).toHaveLength(2)

    // Still paused when the server would accept the sign-in again.
    answer = () => undefined
    expect(await automatic(id)).toContain('401')
    expect(sent(host)).toHaveLength(1)
  })

  it('pauses when the connection itself is refused', async () => {
    const { id, host } = addAccount()
    await mount()
    answer = () => 401
    expect(await automatic(id)).not.toBeNull()
    const refused = sent(host).length
    expect(refused).toBeGreaterThan(0)
    expect(await automatic(id)).toContain('401')
    expect(sent(host)).toHaveLength(refused)
  })

  it('keeps the events it received when one component query is refused', async () => {
    components = ['VEVENT', 'VTODO']
    const { id, host } = addAccount()
    await mount()
    answer = (call) => (call.method === 'REPORT' && call.body.includes('VTODO') ? 401 : undefined)
    expect(await automatic(id)).toContain('401')
    expect(titles()).toEqual([`${host}-home-a-event`])
    // The second calendar is not asked.
    expect(sent(host).some((c) => c.method === 'REPORT' && c.path === '/home/b/')).toBe(false)

    const before = sent(host).length
    await automatic(id)
    expect(sent(host)).toHaveLength(before)
    expect(titles()).toEqual([`${host}-home-a-event`])
  })

  it('does not treat a refused incremental report as an expired sync token', async () => {
    const { id, host } = addAccount()
    await mount()
    expect(await automatic(id)).toBeNull()
    for (const calendar of storage.getCalendarsByAccountId(id)) {
      storage.updateCalendar(calendar.id, { syncToken: 'stored' })
    }
    calls = []
    answer = (call) => (call.method === 'REPORT' ? 401 : undefined)
    expect(await automatic(id)).toContain('401')
    const reports = sent(host).filter((call) => call.method === 'REPORT')
    expect(reports).toHaveLength(1)
    expect(reports[0].body).toContain('sync-collection')
    expect(
      storage.getCalendarsByAccountId(id).every((calendar) => calendar.syncToken === 'stored')
    ).toBe(true)
  })

  it('does not pause for a 403 on a calendar named "Room 401"', async () => {
    calendarNames = { '/home/a/': 'Room 401', '/home/b/': 'Second' }
    const { id, host } = addAccount()
    await mount()
    answer = (call) => (call.method === 'REPORT' && call.path === '/home/a/' ? 403 : undefined)
    expect(await automatic(id)).toContain('Room 401')
    expect(titles()).toEqual([`${host}-home-b-event`])

    calls = []
    answer = () => undefined
    expect(await automatic(id)).toBeNull()
    expect(titles()).toHaveLength(2)
  })

  it('keeps syncing a healthy account', async () => {
    const rejected = addAccount()
    const healthy = addAccount()
    await mount()
    answer = (call) => (call.host === rejected.host ? 401 : undefined)
    expect(await automatic(rejected.id, healthy.id)).not.toBeNull()
    expect(titles()).toContain(`${healthy.host}-home-a-event`)

    calls = []
    expect(await automatic(rejected.id, healthy.id)).toContain('401')
    expect(sent(rejected.host)).toHaveLength(0)
    expect(sent(healthy.host).some(isHomeListing)).toBe(true)
  })

  it('leaves queued edits of a paused account alone', async () => {
    const rejected = addAccount()
    const healthy = addAccount()
    await mount()
    expect(await automatic(rejected.id, healthy.id)).toBeNull()
    answer = (call) => (call.host === rejected.host ? 401 : undefined)
    await automatic(rejected.id)

    const calendarId = storage.getCalendarsByAccountId(rejected.id)[0].id
    const event = makeEvent({ calendarId, title: 'Queued edit' })
    storage.addPendingChange({
      calendarId,
      eventId: event.id,
      type: 'update',
      data: JSON.stringify(event),
    })
    const queued = storage.getPendingChanges()
    calls = []
    await automatic(rejected.id, healthy.id)
    expect(sent(rejected.host)).toHaveLength(0)
    expect(storage.getPendingChanges()).toEqual(queued)
  })
})

describe('resuming automatic sync', () => {
  async function pausedAccount(): Promise<ReturnType<typeof addAccount>> {
    const account = addAccount()
    await mount()
    expect(await automatic(account.id)).toBeNull()
    answer = (call) => (isHomeListing(call) ? 401 : undefined)
    expect(await automatic(account.id)).toContain('401')
    calls = []
    return account
  }

  it('resumes after a manual sync that worked', async () => {
    const { id, host } = await pausedAccount()
    answer = () => undefined
    expect(await manual(id)).toBeNull()
    expect(sent(host).length).toBeGreaterThan(0)
    calls = []
    expect(await automatic(id)).toBeNull()
    expect(sent(host).some(isHomeListing)).toBe(true)
  })

  it.each([401, 403, 503])('stays paused when a manual listing gets %i', async (status) => {
    const { id, host } = await pausedAccount()
    answer = (call) => (isHomeListing(call) ? status : undefined)
    // The cached calendars still sync, but that must not look like a recovery.
    expect(await manual(id)).toContain('stays paused')
    expect(sent(host).some((call) => call.method === 'REPORT')).toBe(true)
    // Manual syncs are always sent.
    expect(sent(host).some(isHomeListing)).toBe(true)
    calls = []
    answer = () => undefined
    expect(await automatic(id)).toContain('401')
    expect(sent(host)).toHaveLength(0)
  })

  it('stays paused when a manual sync only partly worked', async () => {
    const { id, host } = await pausedAccount()
    answer = (call) => (call.method === 'REPORT' && call.path === '/home/a/' ? 503 : undefined)
    expect(await manual(id)).not.toBeNull()
    calls = []
    answer = () => undefined
    expect(await automatic(id)).toContain('401')
    expect(sent(host)).toHaveLength(0)
  })

  it('resumes when the password of the same credential changes', async () => {
    const { id, host, credentialId } = await pausedAccount()
    answer = (call) => (call.password === 'old' ? 401 : undefined)
    await updateCredential(credentialId, { password: 'new' })
    expect(await automatic(id)).toBeNull()
    expect(sent(host).length).toBeGreaterThan(0)
    expect(sent(host).every((call) => call.password === 'new')).toBe(true)
  })

  it('does not blame a new password for a late 401 of the old one', async () => {
    const { id, host, credentialId } = addAccount()
    await mount()
    expect(await automatic(id)).toBeNull()

    let refuse!: (status: number) => void
    const late = new Promise<number>((resolve) => {
      refuse = resolve
    })
    calls = []
    answer = (call) => (isHomeListing(call) && call.password === 'old' ? late : undefined)
    const running = api.syncAll({ active: () => true, accountIds: [id] }).then(
      () => null,
      (error: Error) => error.message
    )
    await vi.waitFor(() => expect(sent(host).some(isHomeListing)).toBe(true))
    await updateCredential(credentialId, { password: 'new' })
    refuse(401)
    await act(async () => {
      expect(await running).toContain('401')
    })

    calls = []
    expect(await automatic(id)).toBeNull()
    expect(sent(host).some((call) => call.password === 'new')).toBe(true)
  })

  it('syncs a paused account when a manual request joins the automatic sweep', async () => {
    const paused = await pausedAccount()
    const healthy = addAccount()
    let release!: () => void
    const gate = new Promise<undefined>((resolve) => {
      release = () => resolve(undefined)
    })
    answer = (call) => (call.host === healthy.host && isHomeListing(call) ? gate : undefined)
    const background = api
      .syncAll({ active: () => true, accountIds: [paused.id, healthy.id] })
      .catch(() => {})
    await vi.waitFor(() => expect(sent(healthy.host).some(isHomeListing)).toBe(true))
    expect(sent(paused.host)).toHaveLength(0)

    const joined = api.syncAll({ accountIds: [paused.id, healthy.id] }).then(
      () => null,
      (error: Error) => error.message
    )
    release()
    await act(async () => {
      await background
      expect(await joined).toBeNull()
    })
    expect(sent(paused.host).some(isHomeListing)).toBe(true)
    // The healthy account is shared, not synced twice.
    expect(new Set(titles()).size).toBe(titles().length)

    calls = []
    expect(await automatic(paused.id)).toBeNull()
    expect(sent(paused.host).length).toBeGreaterThan(0)
  })
})

describe('which 401 counts as a rejected sign-in', () => {
  const credentials = { id: 'x', username: 'me', password: 'old' }

  async function connect(): Promise<{
    client: Awaited<ReturnType<typeof createCalDAVClient>>
    count: () => number
  }> {
    const serverUrl = `https://dav${++accountNumber}.test/`
    const full = { ...credentials, serverUrl }
    const key = signInKey(serverUrl, full, null)
    const client = await createCalDAVClient(serverUrl, full)
    return { client, count: () => rejectionCount(key) }
  }

  it('ignores a refused well-known address when the sign-in works', async () => {
    answer = (call) => (call.path.startsWith('/.well-known/') ? 401 : undefined)
    const { client, count } = await connect()
    expect(count()).toBe(0)
    expect(await client.fetchCalendars()).toHaveLength(2)
    expect(count()).toBe(0)
  })

  it("ignores another user's principal", async () => {
    answer = (call) => (call.path === '/people/other/' ? 401 : undefined)
    const { client, count } = await connect()
    await client.fetchCalendarOwners()
    expect(calls.some((call) => call.path === '/people/other/')).toBe(true)
    expect(count()).toBe(0)
  })

  it('ignores refused details about the user, but not a refused listing', async () => {
    const { client, count } = await connect()
    answer = (call) => (call.path === '/people/me/' ? 401 : undefined)
    calls = []
    expect(await client.fetchCalendarUser()).toBeNull()
    expect(calls.map((call) => call.path)).toEqual(['/people/me/'])
    expect(count()).toBe(0)

    answer = (call) => (isHomeListing(call) ? 401 : undefined)
    await expect(client.fetchCalendarOwners()).rejects.toThrow()
    expect(count()).toBeGreaterThan(0)
  })
})

describe('a server whose stored address refuses the sign-in', () => {
  /** The stored address answers 401, while the root names the principal. */
  async function fallback(): Promise<{ id: string; host: string }> {
    const account = addAccount()
    storage.updateAccount(account.id, { serverUrl: `https://${account.host}/dav/` })
    await mount()
    return account
  }
  const isHomeSet = (call: Call): boolean =>
    call.path === '/people/me/' && call.body.includes('calendar-home-set')

  it.each([
    [401, 503],
    [503, 401],
  ])('retries mixed principal results %i and %i', async (first, second) => {
    const { id, host } = await fallback()
    answer = (call) => (call.path === '/dav/' ? first : call.path === '/' ? second : undefined)
    expect(await automatic(id)).not.toBeNull()
    expect(sent(host).map((call) => call.path)).toEqual(expect.arrayContaining(['/dav/', '/']))
    calls = []
    answer = () => undefined
    expect(await automatic(id)).toBeNull()
    expect(sent(host).some(isHomeListing)).toBe(true)
  })

  it('syncs automatically when another address names the principal', async () => {
    const { id, host } = await fallback()
    answer = (call) => (call.path === '/dav/' ? 401 : undefined)
    expect(await automatic(id)).toBeNull()
    expect(sent(host).some((call) => call.path === '/dav/')).toBe(true)
    const reports = sent(host).filter((call) => call.method === 'REPORT')
    expect(new Set(reports.map((call) => call.path))).toEqual(new Set(['/home/a/', '/home/b/']))
    expect(titles()).toHaveLength(2)

    calls = []
    expect(await automatic(id)).toBeNull()
    expect(sent(host).some(isHomeListing)).toBe(true)
  })

  it('does not blame the sign-in when the calendar home is unavailable', async () => {
    const { id, host } = await fallback()
    answer = (call) => (call.path === '/dav/' ? 401 : isHomeSet(call) ? 503 : undefined)
    expect(await automatic(id)).not.toBeNull()
    expect(sent(host).some((call) => call.path === '/dav/')).toBe(true)
    expect(sent(host).some(isHomeSet)).toBe(true)

    answer = (call) => (call.path === '/dav/' ? 401 : undefined)
    expect(await automatic(id)).toBeNull()
    expect(titles()).toHaveLength(2)
  })

  it.each([
    ['the calendar home is refused too', isHomeSet],
    ['every address refuses it', (call: Call) => call.path === '/'],
  ])('pauses when %s', async (_name, refused) => {
    const { id, host } = await fallback()
    answer = (call) => (call.path === '/dav/' || refused(call) ? 401 : undefined)
    expect(await automatic(id)).not.toBeNull()
    expect(sent(host).some(refused)).toBe(true)

    calls = []
    answer = () => undefined
    expect(await automatic(id)).toContain('401')
    expect(sent(host)).toHaveLength(0)
  })
})

describe('sign-in identity', () => {
  const server = 'https://identity.test/'
  const credentials = {
    id: 'identity',
    serverUrl: server,
    username: 'someone',
    password: 'pässword',
    customHeaders: { 'X-Token': 'header-secret' },
  }

  it('is opaque, stable and different for every change', () => {
    const key = signInKey(server, credentials, null)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(signInKey(server, { ...credentials }, undefined)).toBe(key)
    const changed = [
      signInKey(server, { ...credentials, password: 'other' }, null),
      signInKey(server, { ...credentials, username: 'other' }, null),
      signInKey(server, { ...credentials, customHeaders: { 'X-Token': 'other' } }, null),
      signInKey('https://other.test/', credentials, null),
      signInKey(server, credentials, PROXY),
    ]
    expect(new Set([key, ...changed]).size).toBe(6)
  })

  it('keeps a late refusal of the old password away from the new one', () => {
    const old = signInKey(server, credentials, null)
    const edited = signInKey(server, { ...credentials, password: 'new' }, null)
    noteRejection(old)
    expect(isRejected(old)).toBe(true)
    expect(isRejected(edited)).toBe(false)
  })

  it('forgets a cleared refusal but still notices the next one', () => {
    noteRejection('cleared')
    const before = rejectionCount('cleared')
    clearRejection('cleared')
    expect(rejectionCount('cleared')).toBe(0)
    noteRejection('cleared')
    expect(rejectionCount('cleared')).toBeGreaterThan(before)
  })

  it('drops the oldest refusals once there are too many', () => {
    noteRejection('oldest')
    noteRejection('renewed')
    for (let i = 0; i < MAX_REJECTIONS - 2; i++) noteRejection(`filler-${i}`)
    noteRejection('renewed')
    expect(isRejected('oldest')).toBe(true)
    noteRejection('one more')
    expect(isRejected('oldest')).toBe(false)
    expect(isRejected('renewed')).toBe(true)
  })
})
