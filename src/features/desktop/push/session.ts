import { SKEW, type DavClient } from './dav'
import { decrypt } from './encryption'
import { issueOf, type PushIssue } from './errors'
import { notificationTopic } from './protocol'
import type { PushRecord, Registration } from './store'
import type { Listen } from './stream'

export interface SessionStatus {
  state: 'connecting' | 'listening' | 'retrying' | 'failed'
  /** Collections with a live registration, out of those selected. */
  live: number
  total: number
  issue?: PushIssue
}

interface Options {
  record: PushRecord
  collections: string[]
  dav: DavClient
  /** Must settle before the record counts as changed on this device. */
  persist: () => Promise<void>
  /** Keeps another tab from taking over halfway through a request. */
  work: <T>(task: Promise<T>) => Promise<T>
  active: () => boolean
  listen: Listen
  status: (value: SessionStatus) => void
  sync: () => Promise<void>
  inFlight: () => Promise<void> | undefined
}

// Share a single pending bit across a burst, including messages arriving
// while an earlier push sync is still reading the account.
export function invalidations(
  active: () => boolean,
  sync: () => Promise<void>,
  inFlight?: Options['inFlight']
) {
  let pending = false
  let running = false
  let timer: number | undefined
  function notify() {
    if (!active()) return
    pending = true
    if (running || timer !== undefined) return
    timer = window.setTimeout(async () => {
      timer = undefined
      if (!active()) return
      running = true
      try {
        // A poll may already be reading this account. Consume every hint
        // received while waiting for it with one fresh read.
        while (active()) {
          const existing = inFlight?.()
          if (!existing) {
            pending = false
            await sync()
            break
          }
          await Promise.allSettled([existing])
        }
      } catch {
        /* Normal sync reports errors. */
      } finally {
        running = false
        if (pending) notify()
      }
    }, 750)
  }
  return notify
}

/**
 * Removes one collection's registrations. What cannot be removed stays listed,
 * so it can be retried or shown until the server lets it expire.
 */
export async function dropLocations(
  registration: Registration,
  dav: DavClient,
  keep?: string
): Promise<PushIssue | undefined> {
  let issue: PushIssue | undefined
  const gone = registration.expires + SKEW < Date.now()
  const results = await Promise.all(
    registration.locations.map(async (location) => {
      if (location === keep) return location
      // A known expiry applies to the newest location; older ones end sooner.
      if (gone) return
      try {
        await dav.remove(registration.collection, location)
      } catch (error) {
        issue = issueOf(error, 'davBlocked')
        return location
      }
    })
  )
  registration.locations = results.filter((location) => location !== undefined)
  return issue
}

export const unresolved = ({ locations, pending = 0 }: Registration) =>
  locations.length > 0 || pending > Date.now()

/** One ntfy stream and one key pair per account, shared by all its collections. */
export function startSession(options: Options) {
  const { record, dav, persist, work, listen, status } = options
  const receiver = record.receiver!
  const providerTopic = new URL(record.endpoint).pathname.slice(1)
  const stop = new AbortController()
  const active = () => !stop.signal.aborted && options.active()
  const notify = invalidations(active, options.sync, options.inFlight)
  let wanted = options.collections
  /** Support confirmed, waiting for the stream to open before the POST. */
  const topics = new Map<string, string>()
  const seen: string[] = []
  let connected = false
  let connecting = false
  // Registration is not retroactive, and ntfy does not replay missed messages.
  let catchUp = true
  let failures = 0
  let providerIssue: PushIssue | undefined
  let davIssue: PushIssue | undefined
  let timer: number | undefined
  let reconnect: number | undefined
  let maintaining: Promise<void> | undefined
  let again = false

  const find = (collection: string) => record.registrations.find((r) => r.collection === collection)
  const isLive = (registration?: Registration) =>
    !!registration?.locations.length && registration.expires > Date.now()
  const isDue = (collection: string) => {
    const registration = find(collection)
    if ((registration?.pending ?? 0) > Date.now()) return false
    return !isLive(registration) || registration!.renew <= Date.now()
  }

  function report() {
    if (!active()) return
    const live = wanted.filter((collection) => isLive(find(collection))).length
    let state: SessionStatus['state'] = 'connecting'
    if (reconnect !== undefined) state = 'retrying'
    else if (connected && live) state = 'listening'
    else if (davIssue && !connecting) state = 'failed'
    status({ state, live, total: wanted.length, issue: davIssue ?? providerIssue })
  }

  async function register(collection: string, topic: string) {
    let registration = find(collection)
    if (!registration) {
      registration = { collection, topic, locations: [], expires: 0, renew: 0 }
      record.registrations.push(registration)
    }
    registration.topic = topic
    // Save the attempt first. A lost answer, a crash or a closed tab must not
    // lead to a second registration while the first may still exist.
    registration.pending = Date.now() + 3600000 + SKEW
    try {
      await persist()
    } catch (error) {
      registration.pending = undefined
      throw error
    }
    try {
      const { location, expires } = await dav.register(collection, record.endpoint, receiver)
      registration.pending = undefined
      registration.locations = [...registration.locations.filter((l) => l !== location), location]
      registration.expires = expires ?? Date.now() + 3600000
      registration.renew = Date.now() + (registration.expires - Date.now()) * 0.8
      await persist()
      if (expires === undefined) {
        // Never rely on a lifetime the server did not confirm.
        await dropLocations(registration, dav)
        davIssue = 'rejected'
      } else {
        // Some servers create a new resource on every renewal.
        await dropLocations(registration, dav, location)
      }
      await persist()
    } catch (error) {
      if (issueOf(error, 'storage') !== 'uncertain' && registration.pending) {
        registration.pending = undefined
        await persist()
      }
      throw error
    }
  }

  async function pass() {
    davIssue = undefined
    for (const registration of record.registrations.filter((r) => !wanted.includes(r.collection))) {
      if (!active()) return
      await work(
        (async () => {
          await dropLocations(registration, dav)
          if (!unresolved(registration))
            record.registrations = record.registrations.filter((r) => r !== registration)
          await persist()
        })()
      )
    }
    for (const collection of wanted) {
      if (!isDue(collection) || topics.has(collection)) continue
      if (!active()) return
      try {
        topics.set(collection, await work(dav.discover(collection)))
      } catch (error) {
        davIssue = issueOf(error, 'davBlocked')
        // These would fail the same way for every other calendar.
        if (davIssue === 'auth' || davIssue === 'stale') break
      }
    }
    if (!active()) return
    // An unanswered registration may well exist, so listen for it too.
    const waiting = (c: string) => (find(c)?.pending ?? 0) > Date.now()
    if (wanted.some(waiting)) davIssue ??= 'uncertain'
    // Do not contact the provider for a server without push support.
    if (!connected) {
      if (topics.size || wanted.some((c) => isLive(find(c)) || waiting(c))) connect()
      return
    }
    for (const [collection, topic] of topics) {
      if (!active() || !connected) return
      if (!wanted.includes(collection)) {
        topics.delete(collection)
        continue
      }
      try {
        await work(register(collection, topic))
        topics.delete(collection)
      } catch (error) {
        davIssue = issueOf(error, 'storage')
        topics.delete(collection)
        if (davIssue === 'auth' || davIssue === 'stale' || davIssue === 'storage') break
      }
      // Let a waiting tab take over between two calendars.
      await new Promise((resolve) => setTimeout(resolve))
    }
    if (wanted.some(waiting)) davIssue ??= 'uncertain'
    if (connected && catchUp && wanted.some((c) => isLive(find(c)) || waiting(c))) {
      catchUp = false
      notify()
    }
  }

  function schedule() {
    window.clearTimeout(timer)
    if (!active()) return
    const now = Date.now()
    const times = wanted.map((collection) => {
      const registration = find(collection)
      if ((registration?.pending ?? 0) > now) return registration!.pending!
      return isLive(registration) ? registration!.renew : now + 900000
    })
    // A failed renewal is due already. Do not repeat it in a tight loop.
    timer = window.setTimeout(maintain, Math.max(60000, Math.min(...times, now + 3600000) - now))
  }

  function maintain(): Promise<void> {
    if (maintaining) {
      again = true
      return maintaining
    }
    maintaining = (async () => {
      do {
        again = false
        try {
          await pass()
        } catch (error) {
          davIssue = issueOf(error, 'storage')
        }
        report()
      } while (again && active())
    })().finally(() => {
      maintaining = undefined
      schedule()
    })
    return maintaining
  }

  function connect() {
    if (connecting || connected || reconnect !== undefined || !active()) return
    connecting = true
    const connection = new AbortController()
    const abort = () => connection.abort()
    stop.signal.addEventListener('abort', abort, { once: true })
    const started = Date.now()
    const timeout = window.setTimeout(abort, 30000)
    async function receive(data: string) {
      if (!active() || connection.signal.aborted || data.length > 8192) return
      const msg = JSON.parse(data)
      if (msg.topic !== providerTopic) return
      if (msg.event === 'open' && !connected) {
        window.clearTimeout(timeout)
        connected = true
        connecting = false
        providerIssue = undefined
        report()
        void maintain()
        return
      }
      if (
        !connected ||
        msg.event !== 'message' ||
        msg.encoding !== 'base64' ||
        typeof msg.message !== 'string' ||
        msg.message.length > 5464
      )
        return
      const body = Uint8Array.from(atob(msg.message), (c) => c.charCodeAt(0))
      const xml = await decrypt(receiver, body)
      // The provider could replay an authentic message to cause extra requests.
      const salt = String(body.subarray(0, 16))
      if (seen.includes(salt)) return
      seen.push(salt)
      if (seen.length > 64) seen.shift()
      const topic = notificationTopic(xml)
      if (
        wanted.some((collection) => {
          const registration = find(collection)
          return (
            registration?.topic === topic &&
            (isLive(registration) || (registration?.pending ?? 0) > Date.now())
          )
        })
      )
        notify()
    }
    void listen(record.endpoint, connection.signal, (data) => void receive(data).catch(() => {}))
      .catch((error) => {
        providerIssue = issueOf(error, 'provider')
      })
      .finally(() => {
        window.clearTimeout(timeout)
        stop.signal.removeEventListener('abort', abort)
        abort()
        if (connected && Date.now() - started > 60000) failures = 0
        connected = connecting = false
        catchUp = true
        if (!active()) return
        const delay = Math.min(60000, 1000 * 2 ** Math.min(failures++, 6))
        reconnect = window.setTimeout(() => {
          reconnect = undefined
          void maintain()
        }, delay)
        report()
      })
  }

  report()
  void maintain()
  return {
    record,
    wants: (collection: string) => wanted.includes(collection),
    update(collections: string[]) {
      if (collections.length === wanted.length && collections.every((c) => wanted.includes(c)))
        return
      wanted = collections
      void maintain()
    },
    /** Called when the network or the page comes back. */
    wake() {
      if (reconnect === undefined) return
      window.clearTimeout(reconnect)
      reconnect = undefined
      void maintain()
    },
    /** Stops at once. Resolves when a request already sent has been recorded. */
    async stop() {
      stop.abort()
      window.clearTimeout(timer)
      window.clearTimeout(reconnect)
      await maintaining
    },
  }
}
export type Session = ReturnType<typeof startSession>
