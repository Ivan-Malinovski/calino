import { createDAVClient, urlMatches, type DAVCalendar } from 'tsdav'

export class IncompleteCalendarDiscovery extends Error {}

function trustedUrl(href: string, base: string): URL {
  const url = new URL(href, base)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.origin !== new URL(base).origin ||
    url.username ||
    url.password ||
    url.hash ||
    !href.trim()
  ) {
    throw new IncompleteCalendarDiscovery('Unsafe CalDAV discovery URL')
  }
  return url
}

function collectionKey(href: string) {
  const url = new URL(href)
  url.pathname = url.pathname.replace(/\/$/, '')
  return url.href
}

// Match tsdav's collection-relative resolution even for slashless homes.
export function resolveHomeHref(home: string, href: string) {
  const base = new URL(home)
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return trustedUrl(href, base.href).href
}

function directChild(item: Element, name: string) {
  return Array.from(item.children).find((child) => child.localName === name)
}

function responseStatus(item: Element) {
  const line = directChild(item, 'status')?.textContent?.trim() ?? ''
  return /^HTTP\/\S+\s+(\d{3})\b/i.exec(line)?.[1]
}

// A Depth:1 result can omit the home itself when listing its children. Each
// response must still describe the requested home or a direct child; an
// unrelated resource cannot make the result authoritative for this home.
export function validateHomeListing(doc: Document, home: string) {
  const root = doc.documentElement
  const invalid = (status?: string) =>
    new IncompleteCalendarDiscovery(
      'Invalid calendar home listing' + (status ? ` (${status})` : '')
    )
  if (root.namespaceURI !== 'DAV:' || root.localName !== 'multistatus') throw invalid()
  const responses = []
  for (const item of Array.from(root.children)) {
    if (item.localName !== 'response') continue
    if (item.namespaceURI !== 'DAV:') throw invalid()
    const href = directChild(item, 'href')?.textContent?.trim() ?? ''
    const url = resolveHomeHref(home, href)
    const parent = new URL('.', collectionKey(url)).href
    if (collectionKey(url) !== collectionKey(home) && collectionKey(parent) !== collectionKey(home))
      throw invalid()

    if (directChild(item, 'status') && !responseStatus(item)?.startsWith('2'))
      throw invalid(responseStatus(item))
    let success = false
    for (const stat of Array.from(item.children)) {
      if (stat.localName !== 'propstat') continue
      const code = responseStatus(stat)
      // A missing optional property is common in successful PROPFINDs.
      if (code === '404') continue
      if (!code?.startsWith('2') || !directChild(stat, 'prop')) throw invalid(code)
      success = true
    }
    if (!success) throw invalid()
    responses.push({ item, url })
  }
  if (!responses.length) throw invalid()
  return responses
}

// RFC 4791 §6.2.1 allows multiple DAV:href children. Keep the principal's
// original response during login, before tsdav reduces the set to one URL.
function parseHomes(xml: string, principal: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const response = Array.from(doc.getElementsByTagNameNS('DAV:', 'response')).find((item) =>
    urlMatches(
      principal,
      item.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent?.trim(),
      principal
    )
  )
  const homes = new Map<string, string>()
  for (const stat of Array.from(response?.getElementsByTagNameNS('DAV:', 'propstat') ?? [])) {
    const status = stat.getElementsByTagNameNS('DAV:', 'status')[0]?.textContent
    if (!status || !/^HTTP\/\S+\s+2\d\d\b/i.test(status.trim())) continue
    const sets = stat.getElementsByTagNameNS('urn:ietf:params:xml:ns:caldav', 'calendar-home-set')
    for (const set of Array.from(sets)) {
      for (const child of Array.from(set.children)) {
        if (child.localName !== 'href' || (child.namespaceURI && child.namespaceURI !== 'DAV:'))
          continue
        const url = trustedUrl(child.textContent?.trim() ?? '', principal)
        const key = collectionKey(url.href)
        if (!homes.has(key)) homes.set(key, url.href)
      }
    }
  }
  if (!homes.size) throw new IncompleteCalendarDiscovery('Missing CalDAV calendar home')
  return [...homes.values()]
}

export async function connectCalendars(options: Parameters<typeof createDAVClient>[0]) {
  const { serverUrl, fetch: transport = fetch } = options
  let homes: string[] = []
  let principal: string | undefined
  // Check before proxy rewriting and before tsdav probes each collection's
  // supported reports. Only tsdav's manual .well-known discovery handles 3xx.
  const guardedFetch: typeof fetch = async (input, init) => {
    trustedUrl(input instanceof Request ? input.url : String(input), serverUrl)
    const request: RequestInit & { maxRedirections: number } = {
      ...init,
      redirect: init?.redirect === 'manual' ? 'manual' : 'error',
      // Tauri's HTTP plugin uses this instead of Request.redirect.
      maxRedirections: 0,
    }
    const response = await transport(input, request)
    if (request.redirect === 'error' && response.status >= 300 && response.status < 400) {
      throw new IncompleteCalendarDiscovery('Unexpected CalDAV redirect')
    }
    return response
  }
  const client = await createDAVClient({
    ...options,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      const response = await guardedFetch(input, init)
      if (
        response.ok &&
        init?.method === 'PROPFIND' &&
        typeof init.body === 'string' &&
        init.body.includes(':calendar-home-set')
      ) {
        homes = parseHomes(await response.clone().text(), url)
        principal = url
      }
      if (
        homes.includes(url) &&
        init?.method === 'PROPFIND' &&
        new Headers(init.headers).get('depth') === '1' &&
        (homes.length > 1 || String(init.body).includes('cs:source'))
      ) {
        if (!response.ok)
          throw new IncompleteCalendarDiscovery(`Calendar home listing failed: ${response.status}`)
        validateHomeListing(
          new DOMParser().parseFromString(await response.clone().text(), 'application/xml'),
          url
        )
      }
      return response
    },
  })
  const listCalendars: typeof client.fetchCalendars = async (params) => {
    if (homes.length < 2) return client.fetchCalendars(params)
    const calendars = new Map<string, DAVCalendar>()
    // Reconciliation treats every missing URL as deleted. Never publish a
    // partial listing, even when only the last home failed.
    try {
      for (const homeUrl of homes) {
        const listing = await client.fetchCalendars({
          ...params,
          account: { serverUrl, rootUrl: serverUrl, accountType: 'caldav', homeUrl },
        })
        for (const calendar of listing) {
          const key = collectionKey(calendar.url)
          if (!calendars.has(key)) calendars.set(key, calendar)
        }
      }
    } catch (cause) {
      throw new IncompleteCalendarDiscovery(
        cause instanceof Error ? cause.message : 'Calendar discovery failed',
        { cause }
      )
    }
    return [...calendars.values()]
  }
  // Preserve the previous first-href target for creation and settings; the
  // order of calendar-home-set does not establish personal ownership.
  const primary = homes.length > 1 ? new URL(homes[0]) : undefined
  if (primary && !primary.pathname.endsWith('/')) primary.pathname += '/'
  return { ...client, homes, principal, listCalendars, primaryHome: primary?.href, guardedFetch }
}
