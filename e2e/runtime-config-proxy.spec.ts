import { expect, test } from '@playwright/test'
import { encryptWithMasterPassword } from '../src/lib/crypto'
import { clearState } from './fixtures/localstorage'

const masterPassword = 'test preloaded proxy unlock'
const proxyOrigin = 'http://proxy.test:8123'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods':
    'GET, PUT, DELETE, OPTIONS, PROPFIND, PROPPATCH, REPORT, MKCOL, COPY, MOVE',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Depth, Prefer, If-Match, If-None-Match, X-Follow-Redirects',
  'Access-Control-Expose-Headers': 'ETag, DAV, Location, X-Target-URL',
}

test('a preconfigured account provisions through its proxyUrl', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Playwright baseURL is required')
  await clearState(page)

  const server = `${baseURL}/mock-caldav/dav/`
  const encrypt = (value: string) => encryptWithMasterPassword(value, masterPassword)
  const [url, username, password] = await Promise.all([
    encrypt(server),
    encrypt('user'),
    encrypt('proxy-password'),
  ])

  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      json: {
        version: 1,
        accounts: [
          {
            name: 'Proxied calendar',
            url,
            username,
            password,
            proxyUrl: proxyOrigin,
          },
        ],
      },
      headers: { 'Cache-Control': 'no-store' },
    })
  )

  // A minimal CORS proxy: the first path segment is the encoded target origin.
  const proxiedTargets: string[] = []
  await page.route(`${proxyOrigin}/**`, async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS })
      return
    }

    const target = new URL(request.url())
    const slash = target.pathname.indexOf('/', 1)
    const encodedOrigin = target.pathname.slice(1, slash)
    const rest = target.pathname.slice(slash)
    const targetUrl = decodeURIComponent(encodedOrigin) + rest + target.search
    proxiedTargets.push(targetUrl)

    const headers: Record<string, string> = {}
    for (const name of [
      'authorization',
      'content-type',
      'depth',
      'prefer',
      'if-match',
      'if-none-match',
      'accept',
      'accept-language',
    ]) {
      const value = request.headers()[name]
      if (value) headers[name] = value
    }

    const upstream = await fetch(targetUrl, {
      method: request.method(),
      headers,
      body: request.postDataBuffer() ?? undefined,
      redirect: 'manual',
    })
    const responseHeaders: Record<string, string> = { ...CORS }
    for (const name of ['content-type', 'etag', 'location', 'dav']) {
      const value = upstream.headers.get(name)
      if (value) responseHeaders[name] = value
    }
    await route.fulfill({
      status: upstream.status,
      headers: responseHeaders,
      body: Buffer.from(await upstream.arrayBuffer()),
    })
  })

  const unlock = page.locator('#master-password')
  await page.goto('/settings?tab=caldav')
  await expect(unlock).toBeVisible()
  await unlock.fill(masterPassword)
  await unlock.press('Enter')

  await expect(
    page
      .locator('[data-component="connected-accounts"]')
      .getByText('Proxied calendar', { exact: true })
  ).toBeVisible()
  expect(proxiedTargets.some((targetUrl) => targetUrl.startsWith(server))).toBe(true)
})
