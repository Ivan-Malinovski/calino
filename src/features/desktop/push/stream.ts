import { invoke } from '../tauri'

export type Listen = (
  endpoint: string,
  signal: AbortSignal,
  onData: (data: string) => void
) => Promise<void>

export const listen: Listen = async (endpoint, signal, onData) => {
  const core = (
    globalThis as typeof globalThis & {
      __TAURI__?: { core?: { Channel?: new (fn: (message: string) => void) => unknown } }
    }
  ).__TAURI__?.core
  const call = invoke
  if (!call || !core?.Channel || signal.aborted) throw new Error('Desktop stream unavailable')
  const id = crypto.randomUUID()
  const events = new core.Channel(onData)
  // Native commands run asynchronously. An immediate disable can overtake
  // stream setup. Retry within the three-second shutdown window.
  let retry: number | undefined
  let attempts = 0
  const stop = () => {
    void call('stop_ntfy', { id }).catch(() => {})
    if (++attempts < 3) retry = window.setTimeout(stop, 1000)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await call('ntfy_stream', { endpoint, id, events })
  } finally {
    window.clearTimeout(retry)
    signal.removeEventListener('abort', stop)
  }
}
