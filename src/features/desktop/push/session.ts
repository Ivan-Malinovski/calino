import { createReceiver, decrypt } from './encryption'
import { createEndpoint, matchesNotification } from './protocol'
import type { davRegistration } from './dav'
import type { Listen } from './stream'

export type Status = 'connecting' | 'listening' | 'retrying' | 'failed' | 'off' | 'cleanupFailed'

interface Options {
  origin: string
  dav: ReturnType<typeof davRegistration>
  active: () => boolean
  listen: Listen
  status: (value: Status) => void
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

export function startSession(options: Options) {
  const { origin, dav, listen, status, sync } = options
  const stop = new AbortController()
  const active = () => !stop.signal.aborted && options.active()
  const notify = invalidations(active, sync, options.inFlight)
  let renewal: number | undefined
  let retry: number | undefined
  let registering: Promise<void> | undefined
  let expires = 0
  let renewAt = 0
  let connected = false
  // Registration is not retroactive: reconcile changes before first readiness too.
  let catchUp = true
  let failures = 0
  let stream: AbortController | undefined
  let listening: Promise<void> | undefined
  async function begin() {
    const endpoint = createEndpoint(origin)
    const providerTopic = new URL(endpoint).pathname.slice(1)
    const topic = await dav.discover()
    if (!active()) return
    const receiver = await createReceiver()

    function ready() {
      status('listening')
      // ntfy does not replay frames missed while disconnected.
      if (catchUp) notify()
      catchUp = false
    }
    function register() {
      if (!active() || !connected || registering) return
      window.clearTimeout(renewal)
      registering = dav
        .register(endpoint, receiver)
        .then((until) => {
          if (!active()) return
          expires = until
          if (connected) ready()
          renewAt = Date.now() + (expires - Date.now()) * 0.8
          renewal = window.setTimeout(register, renewAt - Date.now())
        })
        .catch(() => {
          if (!active()) return
          // A failed POST may have succeeded remotely. Never blindly repeat it.
          stop.abort()
          stream?.abort()
          window.clearTimeout(retry)
          status('failed')
          // Rejecting a lifetime or renewal must not leave a known resource
          // behind until the user gets back to Settings. Stop retries cleanup.
          return dav.remove().catch(() => {})
        })
        .finally(() => {
          registering = undefined
        })
    }
    async function connect() {
      if (!active()) return
      const connection = new AbortController()
      stream = connection
      const started = Date.now()
      const timeout = window.setTimeout(() => connection.abort(), 30000)
      async function receive(data: string) {
        if (!active() || connection.signal.aborted || data.length > 8192) return
        const msg = JSON.parse(data)
        if (msg.topic !== providerTopic) return
        if (msg.event === 'open' && !connected) {
          window.clearTimeout(timeout)
          connected = true
          if (Date.now() >= renewAt) register()
          else ready()
          return
        }
        if (
          !connected ||
          expires <= Date.now() ||
          msg.event !== 'message' ||
          msg.encoding !== 'base64' ||
          typeof msg.message !== 'string' ||
          msg.message.length > 5464
        )
          return
        const body = Uint8Array.from(atob(msg.message), (c) => c.charCodeAt(0))
        const xml = await decrypt(receiver, body)
        // A stream may close while WebCrypto is running. The authenticated
        // invalidation still belongs to this session until it is disposed.
        if (matchesNotification(xml, topic)) notify()
      }
      try {
        await listen(endpoint, connection.signal, (data) => void receive(data).catch(() => {}))
      } catch {
        /* Provider errors may contain the secret endpoint. */
      } finally {
        window.clearTimeout(timeout)
        connection.abort()
        if (connected && Date.now() - started > 60000) failures = 0
        if (connected) catchUp = true
        connected = false
        if (active()) {
          status('retrying')
          retry = window.setTimeout(
            () => {
              listening = connect()
            },
            Math.min(60000, 1000 * 2 ** Math.min(failures++, 6))
          )
        }
      }
    }
    listening = connect()
  }
  const startup = begin().catch(() => {
    if (active()) status('failed')
  })
  return async () => {
    stop.abort()
    stream?.abort()
    window.clearTimeout(renewal)
    window.clearTimeout(retry)
    await startup
    // A missing native acknowledgement must not prevent DAV cleanup or lock.
    let timeout: number | undefined
    const closed = Promise.race([
      Promise.resolve(listening).then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = window.setTimeout(() => resolve(false), 3000)
      }),
    ])
    try {
      await registering
      await dav.remove()
      if (!(await closed)) throw new Error('Stream did not close')
    } finally {
      window.clearTimeout(timeout)
    }
  }
}
