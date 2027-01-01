import { afterEach, expect, it, vi } from 'vitest'
import { listen } from '../stream'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../tauri', () => ({ invoke }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('only sends the opaque endpoint, channel and cancellation id to native ntfy', async () => {
  class Channel {
    onmessage: (message: string) => void
    constructor(receive: (message: string) => void) {
      this.onmessage = receive
    }
  }
  vi.stubGlobal('__TAURI__', { core: { Channel } })
  let done!: () => void
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'ntfy_stream')
      return new Promise<void>((resolve) => {
        done = resolve
      })
    done()
    return Promise.resolve()
  })
  const controller = new AbortController()
  const endpoint = 'https://notify.invalid/up0123456789_-'
  const receive = vi.fn()
  const stream = listen(endpoint, controller.signal, receive)
  expect(invoke).toHaveBeenCalledWith('ntfy_stream', {
    endpoint,
    id: expect.any(String),
    events: expect.any(Channel),
  })
  const { id, events } = invoke.mock.calls[0][1]
  events.onmessage('frame')
  expect(receive).toHaveBeenCalledWith('frame')
  controller.abort()
  await stream
  expect(invoke).toHaveBeenLastCalledWith('stop_ntfy', { id })
})
it('fails closed outside Tauri', async () => {
  await expect(
    listen('https://notify.invalid/up0123456789_-', new AbortController().signal, vi.fn())
  ).rejects.toThrow()
  expect(invoke).not.toHaveBeenCalled()
})

it('repeats an early stop with the same id and cancels retries on acknowledgement', async () => {
  vi.useFakeTimers()
  try {
    vi.stubGlobal('__TAURI__', { core: { Channel: class {} } })
    let finish!: () => void
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'ntfy_stream')
        return new Promise<void>((resolve) => {
          finish = resolve
        })
      if (invoke.mock.calls.length === 3) finish()
    })
    const controller = new AbortController()
    const stream = listen('https://notify.invalid/up0123456789_-', controller.signal, vi.fn())
    controller.abort()
    await vi.advanceTimersByTimeAsync(5000)
    await stream
    expect(invoke.mock.calls.slice(1)).toEqual(
      Array(2).fill(['stop_ntfy', { id: invoke.mock.calls[0][1].id }])
    )
  } finally {
    vi.useRealTimers()
  }
})
