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
}

// Share a single pending bit across a burst, including messages arriving
// while an earlier push sync is still reading the account.
export function invalidations(active: () => boolean, sync: () => Promise<void>) {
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
      pending = false
      try {
        await sync()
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
  const notify = invalidations(active, sync)
  let renewal: number | undefined
  let retry: number | undefined
  let registering: Promise<void> | undefined
  let expires = 0
  let renewAt = 0
  let connected = false
  let failures = 0
  let stream: AbortController | undefined
  async function begin() {
    const endpoint = createEndpoint(origin)
    const providerTopic = new URL(endpoint).pathname.slice(1)
    const topic = await dav.discover()
    if (!active()) return
    const receiver = await createReceiver()

    function register() {
      if (!active() || !connected || registering) return
      window.clearTimeout(renewal)
      registering = dav
        .register(endpoint, receiver)
        .then((until) => {
          if (!active()) return
          expires = until
          if (connected) status('listening')
          renewAt = Date.now() + (expires - Date.now()) * 0.8
          renewal = window.setTimeout(register, renewAt - Date.now())
        })
        .catch(() => {
          if (!active()) return
          status('retrying')
          renewal = window.setTimeout(register, 30000)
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
          else status('listening')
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
        connected = false
        if (active()) {
          status('retrying')
          retry = window.setTimeout(connect, Math.min(60000, 1000 * 2 ** Math.min(failures++, 6)))
        }
      }
    }
    void connect()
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
    await registering
    await dav.remove()
  }
}
