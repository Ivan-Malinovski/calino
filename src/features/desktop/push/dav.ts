import { basicAuthHeader } from '@/features/caldav/client/basicAuth'
import { buildProxyUrl } from '@/features/caldav/client/CalDAVClient'
import type { CalDAVAccount, CalDAVCalendar, CalDAVCredentials } from '@/features/caldav/types'
import { selectedCollections } from '@/features/caldav/sync/collectionSelection'
import { isDesktop } from '../tauri'
import type { Receiver } from './encryption'
import { PushError } from './errors'
import { collectionTopic, properties, registrationBody, registrationUrl } from './protocol'
import type { Scope } from './store'

const LIFETIME = 3600000
/** Clock difference allowed before a registration counts as gone. */
export const SKEW = 60000

function plain(value: string) {
  const url = new URL(value)
  return url.username || url.password || url.search || url.hash ? undefined : url
}

/** A proxy sees the credentials, so only HTTPS or this computer will do. */
function trustedProxy(proxyUrl: string) {
  const url = plain(proxyUrl)
  return (
    !!url &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
}

export function eligible(account: CalDAVAccount, calendars: CalDAVCalendar[]) {
  if (account.protocol === 'jmap') return []
  try {
    const server = plain(account.serverUrl)
    if (server?.protocol !== 'https:') return []
    if (account.proxyUrl && !trustedProxy(account.proxyUrl)) return []
    return selectedCollections(calendars, account.collections?.calendars).filter((cal) => {
      if (
        cal.accountId !== account.id ||
        cal.isSubscribed ||
        cal.name === 'Calino Settings' ||
        cal.url.includes('calino-settings') ||
        !URL.canParse(cal.url)
      )
        return false
      const url = plain(cal.url)
      return (
        url?.origin === server.origin &&
        url.href === cal.url &&
        !url.pathname.startsWith('/push_subscription/')
      )
    })
  } catch {
    return []
  }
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

/**
 * `authorize` reads and checks the credential again for every request, and
 * throws if the account no longer matches `scope`. Nothing here keeps it.
 *
 * That takes time, in which the reason for a request can disappear. So every
 * request has an `allowed`, asked again in the same step that sends it. `stale`
 * therefore always means that nothing was sent.
 */
export function davClient(
  scope: Scope,
  authorize: () => Promise<CalDAVCredentials>,
  /** The account still matches `scope` and this tab may use its credentials. */
  valid: () => boolean,
  /** This device still keeps the record that the requests are for. */
  recorded: () => boolean
) {
  async function request(method: string, url: string, allowed: () => boolean, body?: string) {
    const check = () => {
      if (!valid() || !allowed()) throw new PushError('stale')
    }
    check()
    const credential = await authorize()
    if (Object.keys(credential.customHeaders ?? {}).length) throw new PushError('unsupported')
    const options = {
      method,
      body,
      redirect: 'error' as const,
      credentials: 'omit' as const,
      cache: 'no-store' as const,
      maxRedirections: 0,
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: basicAuthHeader(credential.username, credential.password),
        ...(body ? { 'Content-Type': 'application/xml; charset=utf-8' } : {}),
        ...(method === 'PROPFIND' ? { Depth: '0' } : {}),
      },
    }
    const target = scope.proxyUrl ? buildProxyUrl(scope.proxyUrl, url) : url
    // Nothing may come between this and the request.
    check()
    let response: Response
    try {
      response = await fetch(target, options)
    } catch {
      // A browser reports a CORS refusal and a lost connection the same way.
      throw new PushError('davBlocked')
    }
    if (method !== 'PROPFIND' || response.status !== 207)
      await response.body?.cancel().catch(() => {})
    // A proxy may have followed a redirect itself. Then the answer is not ours.
    const final = scope.proxyUrl && response.headers.get('X-Target-URL')
    if (response.redirected || (final && final !== url)) throw new PushError('davBlocked')
    return response
  }
  function check(response: Response) {
    if ([401, 403].includes(response.status)) throw new PushError('auth')
    if (!response.ok) throw new PushError('unsupported')
  }

  async function remove(collection: string, location: string, allowed: () => boolean) {
    // Stored data decides where a DELETE goes, so check it like a response.
    const url = registrationUrl(collection, location)
    if (new URL(url).origin !== new URL(scope.serverUrl).origin) throw new PushError('stale')
    const result = await request('DELETE', url, allowed)
    if (![404, 410].includes(result.status)) check(result)
  }

  return {
    async discover(collection: string, active: () => boolean) {
      const allowed = () => recorded() && active()
      const options = await request('OPTIONS', collection, allowed)
      check(options)
      const capabilities = options.headers.get('DAV')
      // Without CORS exposure a browser cannot read this header. The push
      // properties below are then the only evidence, and are required anyway.
      if (
        capabilities === null
          ? isDesktop
          : !capabilities.split(',').some((t) => t.trim() === 'webdav-push')
      )
        throw new PushError('unsupported')
      const result = await request('PROPFIND', collection, allowed, properties)
      check(result)
      try {
        if (result.status !== 207) throw new Error('Missing properties')
        return collectionTopic(await xml(result), collection)
      } catch {
        throw new PushError('unsupported')
      }
    },

    /** Any error except `uncertain` means that the server created nothing. */
    async register(
      collection: string,
      endpoint: string,
      receiver: Receiver,
      active: () => boolean
    ) {
      const requested = Date.now() + LIFETIME
      const body = registrationBody(endpoint, receiver, requested)
      let result: Response
      try {
        result = await request('POST', collection, () => recorded() && active(), body)
      } catch (error) {
        if (error instanceof PushError && error.code !== 'davBlocked') throw error
        throw new PushError('uncertain')
      }
      const { status } = result
      if ([401, 403].includes(status)) throw new PushError('auth')
      if (status >= 400 && status < 500 && status !== 408) throw new PushError('rejected')
      try {
        if (![201, 204].includes(status)) throw new Error('Unexpected status')
        const location = registrationUrl(collection, result.headers.get('Location') ?? '')
        const expires = Date.parse(result.headers.get('Expires') ?? '')
        const confirmed = expires >= Date.now() + SKEW && expires <= requested + SKEW
        if (confirmed) return { location, confirmed, expires: Math.min(requested, expires) }
        // Not to be used. Then this only says how long it may need removing.
        return { location, confirmed, expires: expires > Date.now() ? expires : requested }
      } catch {
        // Created, but without a usable address. Only the server can expire it.
        throw new PushError('uncertain')
      }
    },

    remove: (collection: string, location: string) => remove(collection, location, recorded),

    /**
     * Only for an address that the server returned after a reset had removed the
     * record. Nothing else would ever remove it. The credentials must still match.
     */
    discard: (collection: string, location: string) => remove(collection, location, () => true),
  }
}
export type DavClient = ReturnType<typeof davClient>
