import { isRejected, noteRejection, signInKey } from '@/features/caldav/client/authRejections'
import { basicAuthHeader } from '@/features/caldav/client/basicAuth'
import { buildProxyUrl } from '@/features/caldav/client/CalDAVClient'
import type { CalDAVAccount, CalDAVCalendar, CalDAVCredentials } from '@/features/caldav/types'
import { selectedCollections } from '@/features/caldav/sync/collectionSelection'
import { isDesktop } from '../tauri'
import type { Receiver } from './encryption'
import { PushError } from './errors'
import { collectionTopic, properties, registrationBody, registrationUrl } from './protocol'
import type { Scope } from './store'

export const REQUEST_LIMIT = 15000
/** Clock difference allowed before a registration counts as gone. */
export const SKEW = 60000

// Some transports ignore AbortSignal. Losing the race leaves a sent
// mutation uncertain even if the ignored response arrives later.
async function bounded<T>(task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(reject, REQUEST_LIMIT)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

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

/** What a request is for. Enough to decide, at any moment, whether it may be sent. */
export type Intent =
  /** For a session that still wants the calendar. Only `register` changes the server. */
  | { kind: 'discover' | 'register'; collection: string; active: () => boolean }
  /** Removing an address that the record lists and no longer uses. */
  | { kind: 'remove'; collection: string; location: string; prepare: () => Promise<void> }

/** The only say in whether a request may be sent. See `authority` in subscription.ts. */
export interface Authority {
  /**
   * Reads and checks the credential again for every request, and throws if the
   * account no longer matches the scope. Nothing here keeps it.
   */
  authorize: () => Promise<CalDAVCredentials>
  /** Must answer from what is true right now, without waiting. */
  permits: (intent: Intent) => boolean
}

/**
 * Reading the credential takes time, in which the reason for a request can
 * disappear or its address can get a new owner. So `permits` is asked again in
 * the same step that sends it. `stale` therefore always means that nothing was sent.
 */
export function davClient(scope: Scope, { authorize, permits }: Authority) {
  async function request(method: string, url: string, intent: Intent, body?: string) {
    const check = () => {
      if (!permits(intent)) throw new PushError('stale')
    }
    check()
    // A stalled password read cannot hold an origin queue forever. The
    // abandoned promise has no continuation capable of dispatching a request.
    const credential = await bounded(authorize()).catch(() => {
      throw new PushError('stale')
    })
    if (Object.keys(credential.customHeaders ?? {}).length) throw new PushError('unsupported')
    if (intent.kind === 'remove') {
      check()
      await intent.prepare()
    }
    const key = signInKey(scope.serverUrl, credential, scope.proxyUrl)
    if (isRejected(key)) throw new PushError('auth')
    const options = {
      method,
      body,
      redirect: 'error' as const,
      credentials: 'omit' as const,
      cache: 'no-store' as const,
      maxRedirections: 0,
      signal: AbortSignal.timeout(REQUEST_LIMIT),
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
      response = await bounded(fetch(target, options))
    } catch {
      throw new PushError('davBlocked')
    }
    if (method !== 'PROPFIND' || response.status !== 207)
      void response.body?.cancel().catch(() => {})
    // A proxy may have followed a redirect itself. Then the answer is not ours.
    const final = scope.proxyUrl && response.headers.get('X-Target-URL')
    if (response.redirected || (final && final !== url)) throw new PushError('davBlocked')
    if (response.status === 401) noteRejection(key)
    return response
  }
  function check(response: Response) {
    if ([401, 403].includes(response.status)) throw new PushError('auth')
    if (!response.ok) throw new PushError('unsupported')
  }

  async function remove(collection: string, location: string, prepare: () => Promise<void>) {
    const url = registrationUrl(collection, location)
    if (new URL(url).origin !== new URL(scope.serverUrl).origin) throw new PushError('stale')
    let result: Response
    try {
      result = await request('DELETE', url, { kind: 'remove', collection, location, prepare })
    } catch (error) {
      if (error instanceof PushError && error.code !== 'davBlocked') throw error
      throw new PushError('uncertain')
    }
    if ([200, 204, 404, 410].includes(result.status)) return
    if (result.status >= 400 && result.status < 500 && result.status !== 408) check(result)
    throw new PushError('uncertain')
  }

  return {
    async discover(collection: string, active: () => boolean) {
      const intent: Intent = { kind: 'discover', collection, active }
      const options = await request('OPTIONS', collection, intent)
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
      const result = await request('PROPFIND', collection, intent, properties)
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
      requested: number,
      active: () => boolean
    ) {
      const body = registrationBody(endpoint, receiver, requested)
      let result: Response
      try {
        result = await request('POST', collection, { kind: 'register', collection, active }, body)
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
        return { location, confirmed, expires: Number.isFinite(expires) ? expires : requested }
      } catch {
        // Created, but without a usable address. Only the server can expire it.
        throw new PushError('uncertain')
      }
    },

    remove,
  }
}
export type DavClient = ReturnType<typeof davClient>
