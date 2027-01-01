import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCalendarBackend } from '../createBackend'
import {
  davRoot,
  metadataResponse,
  multiHomeResponse,
} from '../../../../../e2e/fixtures/multi-home'

const serverUrl = 'https://dav.test' + davRoot
function fixture(extra = '', failure = 0) {
  const requests: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    requests.push(url.href)
    if (failure && url.pathname === '/homes/team/') return new Response(null, { status: failure })
    return new Response(multiHomeResponse(url, init.method!, extra), {
      status: 207,
      headers: { 'Content-Type': 'application/xml' },
    })
  })
  const connect = () =>
    createCalendarBackend(serverUrl, { id: 'test', serverUrl, username: 'me', password: 'test' })
  return { requests, connect }
}
afterEach(() => vi.unstubAllGlobals())

it('lists each home once and retains one copy of each calendar with its access', async () => {
  const { connect, requests } = fixture()
  const backend = await connect()
  expect(await backend.fetchCalendars()).toMatchObject([
    { name: 'My calendar', isDefault: true, readOnly: false },
    {
      name: 'Team calendar',
      url: 'https://dav.test/homes/team/shared/',
      isDefault: false,
      readOnly: true,
      supportedComponents: ['VEVENT'],
    },
  ])
  expect(requests.filter((url) => url.endsWith('/homes/team/'))).toHaveLength(1)
})

it.each([401, 403, 503])('rejects an incomplete listing on %i', async (status) => {
  const backend = await fixture('', status).connect()
  await expect(backend.fetchCalendars()).rejects.toThrow(String(status))
})

it.each([
  'https://outside.test/home/',
  '//outside.test/home/',
  'http://dav.test/home/',
  'https://me:secret@dav.test/',
  'file:///home/',
])('rejects unsafe homes before listing %s', async (href) => {
  const { connect, requests } = fixture(`<d:href>${href}</d:href>`)
  await expect(connect()).rejects.toThrow('Unsafe CalDAV')
  expect(requests.every((url) => url.startsWith('https://dav.test/'))).toBe(true)
})

it('allows a manual same-origin well-known redirect and blocks a foreign calendar before report discovery', async () => {
  const seen: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    seen.push(url.href)
    if (url.pathname === '/.well-known/caldav' && init.redirect === 'manual')
      return new Response(null, { status: 302, headers: { Location: davRoot } })
    if (init.redirect !== 'error') throw new Error('Unprotected request')
    const body = multiHomeResponse(url, init.method!).replace(
      '>shared/',
      '>https://outside.test/shared/'
    )
    return new Response(body, { status: 207, headers: { 'Content-Type': 'application/xml' } })
  })
  const backend = await createCalendarBackend('https://dav.test/', {
    id: 'test',
    serverUrl,
    username: 'me',
    password: 'test',
  })
  await expect(backend.fetchCalendars()).rejects.toThrow('Unsafe CalDAV')
  expect(seen).toContain(serverUrl)
  expect(seen.every((url) => url.startsWith('https://dav.test/'))).toBe(true)
})

it.each(['empty', 'redirect', 'denied'])(
  'rejects a second home with an %s response',
  async (mode) => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input))
      let body = multiHomeResponse(url, init.method!)
      if (url.pathname === '/homes/team/') {
        if (mode === 'redirect')
          return new Response(null, { status: 307, headers: { Location: 'https://outside.test/' } })
        body =
          mode === 'empty'
            ? '<multistatus xmlns="DAV:"/>'
            : body.replaceAll('200 OK', '403 Forbidden')
      }
      return new Response(body, { status: 207, headers: { 'Content-Type': 'application/xml' } })
    })
    const backend = await createCalendarBackend(serverUrl, {
      id: 'test',
      serverUrl,
      username: 'me',
      password: 'test',
    })
    await expect(backend.fetchCalendars()).rejects.toThrow(
      /Invalid calendar home listing|redirect|403/
    )
  }
)

it('resolves against the upstream principal and validates targets before proxy rewriting', async () => {
  const proxy = 'https://proxy.test/dav'
  const prefix = proxy + '/' + encodeURIComponent('https://dav.test')
  const seen: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const target = String(input)
    seen.push(target)
    const upstream = new URL(target.slice(prefix.length), serverUrl)
    const body = multiHomeResponse(upstream, init.method!).replace(
      '>shared/',
      '>//outside.test/shared/'
    )
    return new Response(body, { status: 207, headers: { 'Content-Type': 'application/xml' } })
  })
  const backend = await createCalendarBackend(
    serverUrl,
    {
      id: 'test',
      serverUrl,
      username: 'me',
      password: 'test',
    },
    proxy
  )
  await expect(backend.fetchCalendars()).rejects.toThrow('Unsafe CalDAV')
  expect(seen).toContain(prefix + '/homes/team/')
  expect(seen.every((url) => url.startsWith(prefix + '/'))).toBe(true)
})

it('does not send credentials to a different principal origin', async () => {
  const requests: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    requests.push(url.href)
    const body = multiHomeResponse(url, init.method!).replace(
      '>/people/me/',
      '>https://outside.test/me/'
    )
    return new Response(body, { status: 207, headers: { 'Content-Type': 'application/xml' } })
  })
  await expect(
    createCalendarBackend(serverUrl, { id: 'test', serverUrl, username: 'me', password: 'test' })
  ).rejects.toThrow('Unsafe CalDAV')
  expect(requests.every((url) => url.startsWith('https://dav.test/'))).toBe(true)
})

async function metadataBackend(changeTeam = (xml: string) => xml) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input))
      const xml = metadataResponse(url, init.method!, String(init.body))
      return new Response(url.pathname === '/homes/team/' ? changeTeam(xml) : xml, {
        status: 207,
        headers: { 'Content-Type': 'application/xml' },
      })
    })
  )
  return createCalendarBackend(serverUrl, {
    id: 'test',
    serverUrl,
    username: 'me',
    password: 'test',
  })
}

it('resolves group owners against their own home once and excludes self', async () => {
  const backend = await metadataBackend()
  expect(await backend.fetchCalendarOwners!()).toEqual([
    { calendarUrl: 'https://dav.test/homes/team/shared/', address: 'group@example.test' },
  ])
})

it('merges subscriptions by collection, resolving identical relative paths per home', async () => {
  const backend = await metadataBackend()
  expect(await backend.fetchSubscribedCollections!()).toMatchObject([
    { url: 'https://dav.test/homes/me/feed/', source: 'https://dav.test/PersonalFeed.ics' },
    { url: 'https://dav.test/homes/team/feed/', source: 'https://dav.test/TeamFeed.ics' },
  ])
})

it.each(['fetchCalendars', 'fetchCalendarOwners', 'fetchSubscribedCollections'] as const)(
  '%s rejects a wrong-home multistatus',
  async (method) => {
    const backend = await metadataBackend(() =>
      multiHomeResponse(new URL('https://dav.test/wrong-home/'), 'PROPFIND')
    )
    await expect(backend[method]!()).rejects.toThrow()
  }
)

describe.each(['fetchCalendarOwners', 'fetchSubscribedCollections'] as const)('%s', (method) => {
  it('rejects a failed second home', async () => {
    await expect((await fixture('', 503).connect())[method]!()).rejects.toThrow()
  })
  it.each([
    ['empty', () => '<multistatus xmlns="DAV:"/>'],
    ['malformed', () => '<broken'],
    ['partial denial', (xml: string) => xml.replace('200 OK', '403 Forbidden')],
    ['foreign href', (xml: string) => xml.replace('<d:href>', '<d:href>https://outside.test/')],
  ] as const)('rejects a second home with %s', async (_, change) => {
    await expect((await metadataBackend(change))[method]!()).rejects.toThrow()
  })
})

it('rejects a foreign owner before reading the principal', async () => {
  const backend = await metadataBackend((xml) =>
    xml.replace('../../people/group/', '//outside.test/group/')
  )
  await expect(backend.fetchCalendarOwners!()).rejects.toThrow('Unsafe CalDAV')
  expect(
    vi.mocked(fetch).mock.calls.every(([url]) => new URL(String(url)).origin === 'https://dav.test')
  ).toBe(true)
})

it('rejects a home listing that mixes a valid self response with an unrelated resource', async () => {
  const unrelated =
    '<d:response><d:href>/wrong-home/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
  const self = unrelated.replace('/wrong-home/', '/homes/team/')
  const backend = await metadataBackend((xml) =>
    xml
      .replace(/<d:response>[\s\S]*?<\/d:response>/g, '')
      .replace('</d:multistatus>', self + unrelated + '</d:multistatus>')
  )
  await expect(backend.fetchCalendars()).rejects.toThrow('Invalid calendar home listing')
})

it('allows a genuinely empty home with only its own successful collection response', async () => {
  const self =
    '<d:response><d:href>/homes/team/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
  const backend = await metadataBackend((xml) =>
    xml
      .replace(/<d:response>[\s\S]*?<\/d:response>/g, '')
      .replace('</d:multistatus>', self + '</d:multistatus>')
  )
  expect((await backend.fetchCalendars()).map((c) => c.name)).toEqual(['My calendar'])
})
