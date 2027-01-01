import { invoke } from '../tauri'
import { PushError } from './errors'

export type Listen = (
  endpoint: string,
  signal: AbortSignal,
  onData: (data: string) => void
) => Promise<void>

/** Native stream: its own cookie-free HTTP client, no CORS, same limits in Rust. */
const native: Listen = async (endpoint, signal, onData) => {
  const core = (
    globalThis as typeof globalThis & {
      __TAURI__?: { core?: { Channel?: new (fn: (message: string) => void) => unknown } }
    }
  ).__TAURI__?.core
  const call = invoke
  if (!call || !core?.Channel || signal.aborted) throw new PushError('provider')
  const id = crypto.randomUUID()
  const events = new core.Channel((data) => {
    if (!signal.aborted) onData(data)
  })
  // Native commands run asynchronously. An immediate disable can overtake
  // stream setup. Only settlement of the stream command ends ownership of this id.
  let retry: number | undefined
  const stop = () => {
    void call('stop_ntfy', { id }).catch(() => {})
    retry = window.setTimeout(stop, 1000)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await call('ntfy_stream', { endpoint, id, events })
  } catch {
    throw new PushError('provider')
  } finally {
    window.clearTimeout(retry)
    signal.removeEventListener('abort', stop)
  }
}

const IDLE = 90000
const MAX_FRAME = 8192
const MAX_PER_SECOND = 16

async function open(url: string, signal: AbortSignal, accept: string) {
  let response: Response
  try {
    response = await fetch(url, {
      signal,
      headers: { Accept: accept },
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
  } catch {
    throw new PushError('providerBlocked')
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new PushError('provider')
  }
  return { response, reader: response.body.getReader() }
}

/** Active tab only. Uses a plain fetch, never the browser's own push service. */
const browser: Listen = async (endpoint, signal, onData) => {
  if (signal.aborted) throw new PushError('provider')
  const connection = new AbortController()
  const stop = () => connection.abort()
  let idle: number | undefined
  const alive = () => {
    window.clearTimeout(idle)
    idle = window.setTimeout(stop, IDLE)
  }
  signal.addEventListener('abort', stop, { once: true })
  alive()
  try {
    const probe = await open(endpoint + '?up=1', connection.signal, 'application/json')
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let body = ''
    let size = 0
    for (;;) {
      const { done, value } = await probe.reader.read()
      if (done) break
      size += value.length
      if (size > 1024) throw new PushError('provider')
      body += decoder.decode(value, { stream: true })
    }
    if (JSON.parse(body + decoder.decode())?.unifiedpush?.version !== 1)
      throw new PushError('provider')

    alive()
    const { response, reader } = await open(
      endpoint + '/sse',
      connection.signal,
      'text/event-stream'
    )
    if (response.headers.get('Content-Type')?.split(';')[0].trim() !== 'text/event-stream')
      throw new PushError('provider')
    const text = new TextDecoder('utf-8', { fatal: true })
    let buffer = ''
    let since = Date.now()
    let count = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      alive()
      if (Date.now() - since >= 1000) {
        since = Date.now()
        count = 0
      }
      buffer += text.decode(value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop()!
      // ntfy sends one JSON line per event. Anything larger is not ours.
      if (buffer.length > MAX_FRAME) throw new PushError('provider')
      for (const frame of frames) {
        const lines = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
        if (frame.length > MAX_FRAME || lines.length > 1) throw new PushError('provider')
        if (!lines.length) continue
        if (++count > MAX_PER_SECOND) throw new PushError('provider')
        if (!signal.aborted) onData(lines[0].slice(5).trimStart())
      }
    }
  } catch (error) {
    throw error instanceof PushError ? error : new PushError('provider')
  } finally {
    window.clearTimeout(idle)
    signal.removeEventListener('abort', stop)
    // Also closes the response if the loop stopped early.
    stop()
  }
}

export const listen: Listen = invoke ? native : browser
