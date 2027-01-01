import {
  postState,
  backoff,
  demote,
  leftovers,
  live as isLive,
  register as postIntent,
  removals,
  removeLeftovers,
  serialize,
  unresolved,
} from './registration'
import type { DavClient } from './dav'
import { decrypt } from './encryption'
import { issueOf, PushError, type PushIssue } from './errors'
import { notificationTopic } from './protocol'
import type { PushRecord } from './store'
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
  held: (collection: string) => number
  /** A registration was answered, so removals that gave way to it can go on. */
  registered: () => void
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
  // Also right after a start: an earlier removal may still be in doubt.
  let force = true
  /** A request was not sent, as the accounts had changed before `update` said so. */
  let overtaken = false
  /** Registrations that failed with a clear answer. */
  const refused = new Map<string, { tries: number; next: number; issue: PushIssue }>()

  const find = (collection: string) => record.registrations.find((r) => r.collection === collection)
  const waiting = (collection: string) => postState(find(collection)) !== 'idle'
  /** A removal without an answer could still hit a new registration. Settle it first. */
  const inDoubt = (collection: string) => {
    const registration = find(collection)
    return !!registration && leftovers(registration).length > 0
  }
  const isDue = (collection: string) => {
    if (waiting(collection) || inDoubt(collection) || options.held(collection) > Date.now())
      return false
    if ((refused.get(collection)?.next ?? 0) > Date.now()) return false
    const registration = find(collection)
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
    try {
      const confirmed = await serialize(collection, async () => {
        if (!active() || !wanted.includes(collection)) throw new PushError('stale')
        if (!isDue(collection)) throw new PushError('uncertain')
        let registration = find(collection)
        if (!registration) {
          registration = { collection, topic, locations: [], ends: {}, renew: 0 }
          record.registrations.push(registration)
        }
        return postIntent(registration, topic, persist, (requested) =>
          dav.register(
            collection,
            record.endpoint,
            receiver,
            requested,
            () => active() && wanted.includes(collection) && requested > Date.now()
          )
        )
      })
      const registration = find(collection)!
      if (await removeLeftovers(registration, dav, persist)) await persist()
      if (!confirmed) throw new PushError('rejected')
    } finally {
      options.registered()
    }
  }

  async function pass() {
    davIssue = undefined
    const now = force
    force = false
    for (const registration of record.registrations) {
      if (!active()) return
      // Read for each one: the selection can change during these requests.
      const unwanted = !wanted.includes(registration.collection)
      const expired = !!registration.active && !isLive(registration)
      if (!unwanted && !expired && !leftovers(registration).length) continue
      await work(
        (async () => {
          if (unwanted || expired) demote(registration)
          let changed = await removeLeftovers(registration, dav, persist, now)
          if (unwanted && !unresolved(registration)) {
            record.registrations = record.registrations.filter((r) => r !== registration)
            changed = true
          }
          if (changed) await persist()
        })()
      )
    }
    for (const collection of wanted) {
      if (!isDue(collection) || topics.has(collection)) continue
      if (!active()) return
      try {
        topics.set(collection, await work(dav.discover(collection, active)))
      } catch (error) {
        davIssue = issueOf(error, 'davBlocked')
        if (davIssue === 'stale') overtaken = true
        // These would fail the same way for every other calendar.
        if (davIssue === 'auth' || davIssue === 'stale') break
      }
    }
    if (!active()) return
    // Do not contact the provider for a server without push support.
    if (!connected) {
      // An unanswered registration may well exist, so listen for it too.
      if (topics.size || wanted.some((c) => isLive(find(c)) || waiting(c))) connect()
      return
    }
    for (const [collection, topic] of topics) {
      if (!active() || !connected) return
      topics.delete(collection)
      if (!wanted.includes(collection) || !isDue(collection)) continue
      try {
        const needsCatchUp = !isLive(find(collection))
        await work(register(collection, topic))
        catchUp ||= needsCatchUp
        refused.delete(collection)
      } catch (error) {
        davIssue = issueOf(error, 'storage')
        if (davIssue === 'stale') overtaken = true
        // Never sent. A calendar that is selected again need not wait for that.
        if (davIssue !== 'uncertain' && davIssue !== 'stale') {
          const tries = refused.get(collection)?.tries ?? 0
          // A minute while the current one still lasts, so it can be replaced in time.
          const next = backoff(isLive(find(collection)) ? 60000 : 900000, tries)
          refused.set(collection, { tries: tries + 1, next, issue: davIssue })
        }
        if (davIssue === 'auth' || davIssue === 'stale' || davIssue === 'storage') break
      }
      // Let a waiting tab take over between two calendars.
      await new Promise((resolve) => setTimeout(resolve))
    }
    if (connected && catchUp && wanted.some((c) => isLive(find(c)) || waiting(c))) {
      catchUp = false
      notify()
    }
  }

  /** Why a collection that was skipped this time is still not registered. */
  function remainingIssue(): PushIssue | undefined {
    for (const collection of wanted) {
      if (waiting(collection)) return 'uncertain'
      const issue = refused.get(collection)?.issue
      if (issue) return issue
      if (
        !isLive(find(collection)) &&
        (inDoubt(collection) || options.held(collection) > Date.now())
      )
        return 'uncertain'
    }
  }

  function schedule() {
    window.clearTimeout(timer)
    if (!active()) return
    const now = Date.now()
    const times = wanted.flatMap((collection) => {
      const registration = find(collection)
      const held = options.held(collection)
      if (held > now)
        return [held, registration?.active ? registration.ends[registration.active] : held]
      if (!isLive(registration)) return refused.get(collection)?.next ?? now + 900000
      const end = registration!.ends[registration!.active!]
      return [Math.max(registration!.renew, refused.get(collection)?.next ?? 0), end]
    })
    for (const registration of record.registrations) {
      const list = leftovers(registration)
      if (!list.length) continue
      times.push(removals.get(registration)?.next ?? now)
      times.push(
        ...list.map((location) => registration.deleting?.[location] ?? registration.ends[location])
      )
    }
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
        davIssue ??= remainingIssue()
        report()
      } while (again && active())
      // In the same step as the check above, so no request for another pass is lost.
      maintaining = undefined
      schedule()
    })()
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
          return registration?.topic === topic && (isLive(registration) || waiting(collection))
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
      const same =
        collections.length === wanted.length && collections.every((c) => wanted.includes(c))
      if (same && !overtaken) return
      overtaken = false
      wanted = collections
      // A calendar selected again must not wait for the next removal attempt.
      force = true
      void maintain()
    },
    /** Retries removals now, after whatever is being sent. */
    retry() {
      force = true
      return maintain()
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
