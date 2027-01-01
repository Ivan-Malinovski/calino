import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listen } from '../stream'

vi.mock('../../tauri', () => ({ invoke: undefined }))

const endpoint = 'https://notify.invalid/up0123456789_-'
const encoder = new TextEncoder()
const receive = vi.fn()
const request = vi.fn()
let controller: AbortController
let source: ReadableStreamDefaultController<Uint8Array>
const send = (text: string) => source.enqueue(encoder.encode(text))

function events(signal: AbortSignal, type = 'text/event-stream; charset=utf-8') {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      source = c
      signal.addEventListener('abort', () => c.error(new DOMException('', 'AbortError')))
    },
  })
  return new Response(body, { headers: { 'Content-Type': type } })
}
const probe = (body = '{"unifiedpush":{"version":1}}') => new Response(body)
/** Attaches a handler at once, so an early rejection is not unhandled. */
function start() {
  const result = listen(endpoint, controller.signal, receive).then(
    () => 'closed',
    (error) => error.code
  )
  return result
}
async function opened() {
  const result = start()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  return result
}

beforeEach(() => {
  vi.resetAllMocks()
  controller = new AbortController()
  request.mockImplementation(async (url: string, init: RequestInit) =>
    url.endsWith('/sse') ? events(init.signal!) : probe()
  )
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  controller.abort()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('checks the provider, then streams without credentials, redirects or a referrer', async () => {
  const result = start()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(request.mock.calls.map(([url]) => url)).toEqual([endpoint + '?up=1', endpoint + '/sse'])
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    expect(Object.keys(init.headers)).toEqual(['Accept'])
  }
  send('event: open\r\nda')
  send('ta: {"event":"open"}\r\n\r\n: comment\n\ndata: 42\n\n')
  await vi.waitFor(() => expect(receive.mock.calls).toEqual([['{"event":"open"}'], ['42']]))
  source.close()
  expect(await result).toBe('closed')
})

it('stops at once on abort', async () => {
  const result = start()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  controller.abort()
  expect(await result).toBe('provider')
  expect(request.mock.calls[1][1].signal.aborted).toBe(true)
})

it('reports a refused request apart from a bad provider', async () => {
  request.mockRejectedValue(new TypeError('Failed to fetch'))
  expect(await start()).toBe('providerBlocked')
  expect(request).toHaveBeenCalledTimes(1)
})

it.each(['{}', 'not json', '{"unifiedpush":{"version":2}}', ' '.repeat(2000)])(
  'never opens a stream after the probe answer %#',
  async (body) => {
    request.mockImplementation(async () => probe(body))
    expect(await start()).toBe('provider')
    expect(request).toHaveBeenCalledTimes(1)
  }
)

it('requires an event stream', async () => {
  request.mockImplementation(async (url: string, init: RequestInit) =>
    url.endsWith('/sse') ? events(init.signal!, 'text/html') : probe()
  )
  expect(await start()).toBe('provider')
})

it.each([
  ['an oversized frame', 'data: ' + 'x'.repeat(8200) + '\n\n'],
  ['an endless frame', 'x'.repeat(8200)],
  ['a frame with several data lines', 'data: 1\ndata: 2\n\n'],
  ['a flood', 'data: 1\n\n'.repeat(17)],
])('closes on %s', async (_name, text) => {
  const result = start()
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(source).toBeDefined())
  send(text)
  expect(await result).toBe('provider')
  expect(request.mock.calls[1][1].signal.aborted).toBe(true)
  expect(receive.mock.calls.length).toBeLessThanOrEqual(16)
})

it('closes a stream that went silent', async () => {
  vi.useFakeTimers()
  const result = opened()
  await vi.advanceTimersByTimeAsync(80000)
  send(': keepalive\n\n')
  await vi.advanceTimersByTimeAsync(80000)
  expect(request.mock.calls[1][1].signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(11000)
  expect(await result).toBe('provider')
})
