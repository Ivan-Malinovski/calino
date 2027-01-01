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
  const stop = () => void call('stop_ntfy', { id }).catch(() => {})
  signal.addEventListener('abort', stop, { once: true })
  try {
    await call('ntfy_stream', { endpoint, id, events })
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
