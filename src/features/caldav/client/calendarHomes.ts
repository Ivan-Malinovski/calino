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
      }
      // tsdav accepts an empty multistatus as an empty listing. A Depth:1
      // PROPFIND must at least include the home itself, even with no children.
      if (
        homes.length > 1 &&
        homes.includes(url) &&
        response.ok &&
        new Headers(init?.headers).get('depth') === '1'
      ) {
        const xml = new DOMParser().parseFromString(
          await response.clone().text(),
          'application/xml'
        )
        if (!xml.getElementsByTagNameNS('DAV:', 'response').length) {
          throw new IncompleteCalendarDiscovery('Invalid calendar home listing')
        }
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
  // Creation and settings stay on the original home, including when it
  // has no calendars and the first visible one belongs to a group.
  const primary = homes.length > 1 ? new URL(homes[0]) : undefined
  if (primary && !primary.pathname.endsWith('/')) primary.pathname += '/'
  return { ...client, listCalendars, primaryHome: primary?.href, guardedFetch }
}
