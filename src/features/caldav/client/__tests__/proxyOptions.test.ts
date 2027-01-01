// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Vite replaces Node modules with browser polyfills, so run the real proxy in
// its own process. A preload script stands in for the DAV server and reports
// what it was asked.
const { spawn } = globalThis.process.getBuiltinModule('node:child_process')
const { createServer } = globalThis.process.getBuiltinModule('node:net')
const stub = `globalThis.fetch = async (url, init) => new Response(null, { headers: {
  DAV: '1, calendar-access, webdav-push',
  ETag: JSON.stringify([init.method, url, init.redirect, Object.keys(init.headers)]),
} })`
const origin = 'https://calendar.example'
let base: string
let proxy: ReturnType<typeof spawn>

const send = (method: string, target: string, headers: Record<string, string> = {}) =>
  fetch(base + '/' + encodeURIComponent(target) + '/dav/work/', { method, headers })

beforeAll(async () => {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()))
  const { port } = probe.address() as { port: number }
  await new Promise((resolve) => probe.close(resolve))
  base = 'http://127.0.0.1:' + port
  proxy = spawn(
    globalThis.process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(stub), 'proxy/server.mjs'],
    {
      stdio: 'ignore',
      env: { PORT: String(port), ALLOWED_ORIGINS: origin, ALLOWED_TARGETS: 'dav.example' },
    }
  )
  await vi.waitFor(async () => expect((await fetch(base + '/health')).ok).toBe(true), 5000)
})
afterAll(() => {
  proxy.kill()
})

it('answers a preflight without contacting the DAV server', async () => {
  const result = await send('OPTIONS', 'https://dav.example', {
    Origin: origin,
    'Access-Control-Request-Method': 'OPTIONS',
  })
  expect(result.status).toBe(204)
  expect(result.headers.get('access-control-allow-origin')).toBe(origin)
  expect(result.headers.get('etag')).toBeNull()
})

it('forwards a DAV OPTIONS request and exposes its capabilities', async () => {
  const result = await send('OPTIONS', 'https://dav.example', {
    Origin: origin,
    Authorization: 'Basic c3ludGhldGlj',
    Cookie: 'private=1',
  })
  expect(result.status).toBe(200)
  expect(result.headers.get('dav')).toContain('webdav-push')
  expect(result.headers.get('access-control-expose-headers')).toContain('DAV')
  const [method, url, redirect, headers] = JSON.parse(result.headers.get('etag')!)
  expect([method, url, redirect]).toEqual(['OPTIONS', 'https://dav.example/dav/work/', 'manual'])
  expect(headers).toContain('authorization')
  expect(headers).not.toContain('cookie')
})

it.each([
  ['another origin', 'https://dav.example', 'https://evil.example'],
  ['no origin', 'https://dav.example', ''],
  ['a host outside the allowlist', 'https://other.example', origin],
  ['loopback', 'https://127.0.0.1', origin],
  ['cloud metadata', 'http://169.254.169.254', origin],
])('still refuses a DAV OPTIONS request for %s', async (_name, target, from) => {
  const result = await send('OPTIONS', target, from ? { Origin: from } : {})
  expect(result.status).toBe(403)
  expect(result.headers.get('etag')).toBeNull()
})
