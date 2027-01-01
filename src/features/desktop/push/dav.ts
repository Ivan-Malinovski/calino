import { basicAuthHeader } from '@/features/caldav/client/basicAuth'
import type { CalDAVAccount, CalDAVCalendar, CalDAVCredentials } from '@/features/caldav/types'
import { selectedCollections } from '@/features/caldav/sync/collectionSelection'
import type { Receiver } from './encryption'
import { collectionTopic, properties, registrationBody, registrationUrl } from './protocol'

export interface Target {
  accountId: string
  credentialId: string
  username: string
  serverUrl: string
  collection: string
}

export function eligible(account: CalDAVAccount, calendars: CalDAVCalendar[]) {
  if (account.protocol === 'jmap' || account.proxyUrl) return []
  return selectedCollections(calendars, account.collections?.calendars).filter((cal) => {
    if (
      cal.accountId !== account.id ||
      cal.isSubscribed ||
      cal.name === 'Calino Settings' ||
      cal.url.includes('calino-settings')
    )
      return false
    try {
      const server = new URL(account.serverUrl)
      const url = new URL(cal.url)
      return (
        server.protocol === 'https:' &&
        !server.username &&
        !server.password &&
        !server.search &&
        !server.hash &&
        url.origin === server.origin &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search &&
        url.href === cal.url &&
        !url.pathname.startsWith('/push_subscription/')
      )
    } catch {
      return false
    }
  })
}

export function current(
  target: Target,
  account: CalDAVAccount | undefined,
  calendars: CalDAVCalendar[]
) {
  return (
    !!account &&
    account.id === target.accountId &&
    account.serverUrl === target.serverUrl &&
    account.username === target.username &&
    account.credentialId === target.credentialId &&
    eligible(account, calendars).some((cal) => cal.url === target.collection)
  )
}

async function xml(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty DAV response')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return body + decoder.decode()
      bytes += value.length
      if (bytes > 32768) throw new Error('Oversized DAV response')
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function davRegistration(
  target: Target,
  credential: CalDAVCredentials,
  active: () => boolean
) {
  const url = new URL(target.collection)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.origin !== new URL(target.serverUrl).origin ||
    credential.id !== target.credentialId ||
    credential.username !== target.username ||
    new URL(credential.serverUrl).origin !== new URL(target.serverUrl).origin ||
    Object.keys(credential.customHeaders ?? {}).length
  )
    throw new Error('Unsupported account')
  const authorization = basicAuthHeader(credential.username, credential.password)
  const { collection } = target
  const locations = new Set<string>()
  let uncertain = false
  async function request(method: string, url: string, body?: string) {
    if (method !== 'DELETE' && !active()) throw new Error('Inactive subscription')
    const options = {
      method,
      body,
      redirect: 'error' as const,
      maxRedirections: 0,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: authorization,
        ...(body ? { 'Content-Type': 'application/xml; charset=utf-8' } : {}),
        ...(method === 'PROPFIND' ? { Depth: '0' } : {}),
      },
    }
    const response = await fetch(url, options)
    if (method !== 'PROPFIND' || response.status !== 207) await response.body?.cancel()
    if (method === 'DELETE' && [404, 410].includes(response.status)) return response
    if (!response.ok || response.redirected) throw new Error('DAV request failed')
    return response
  }
  return {
    async discover() {
      const options = await request('OPTIONS', collection)
      if (
        !options.headers
          .get('DAV')
          ?.split(',')
          .some((t) => t.trim() === 'webdav-push')
      )
        throw new Error('Unsupported DAV server')
      const result = await request('PROPFIND', collection, properties)
      if (result.status !== 207) throw new Error('Missing properties')
      return collectionTopic(await xml(result), collection)
    },
    async register(endpoint: string, receiver: Receiver) {
      const requested = Date.now() + 3600000
      // A lost POST response may still have created a registration.
      uncertain = true
      const result = await request(
        'POST',
        collection,
        registrationBody(endpoint, receiver, requested)
      )
      if (![201, 204].includes(result.status)) throw new Error('Registration failed')
      const location = registrationUrl(collection, result.headers.get('Location') ?? '')
      locations.add(location)
      uncertain = false
      const expires = Date.parse(result.headers.get('Expires') ?? '')
      if (!Number.isFinite(expires) || expires < Date.now() + 60000 || expires > requested + 60000)
        throw new Error('Invalid expiration')
      // Some servers allocate a new resource on renewal.
      for (const previous of locations) {
        if (previous !== location) {
          if (!active()) throw new Error('Inactive subscription')
          await request('DELETE', previous)
          locations.delete(previous)
        }
      }
      return Math.min(requested, expires)
    },
    async remove() {
      const results = await Promise.allSettled(
        [...locations].map(async (url) => {
          await request('DELETE', url)
          locations.delete(url)
        })
      )
      if (uncertain || results.some((result) => result.status === 'rejected'))
        throw new Error('Cleanup incomplete')
    },
  }
}
