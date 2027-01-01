import { expect, test } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

test('desktop WebDAV Push is session-only and cleans up on disable', async ({ page }) => {
  await clearState(page)
  await seedAccount(page, {
    name: 'Synthetic',
    serverUrl: 'https://dav.invalid/dav/',
    username: 'user',
    password: 'synthetic',
    calendars: [{ name: 'Work', path: 'work/' }],
  })
  // Both boundaries are synthetic. Never send provider or DAV requests.
  await page.route('https://*.invalid/**', (route) => route.abort())
  await page.addInitScript(() => {
    let close: () => void
    window.addEventListener('fixture-disconnect', () => close())
    class Channel {
      send: (value: string) => void
      constructor(send: (value: string) => void) {
        this.send = send
      }
    }
    Object.assign(window, {
      __TAURI__: {
        core: {
          Channel,
          invoke: async (cmd: string, args: { events: Channel; endpoint: string }) => {
            if (cmd === 'push_available') return true
            if (cmd === 'ntfy_stream') {
              args.events.send(
                JSON.stringify({ event: 'open', topic: new URL(args.endpoint).pathname.slice(1) })
              )
              return new Promise<void>((resolve) => {
                close = resolve
              })
            }
            if (cmd === 'stop_ntfy') return close()
            if (cmd === 'shortcut_backend') return 'native'
            if (cmd === 'mini_active') return false
          },
        },
      },
    })
    const original = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href)
      if (url.origin !== 'https://dav.invalid') return original(input, init)
      if (url.pathname === '/push_subscription/fixture' && init?.method === 'DELETE') {
        sessionStorage.setItem('test-deleted', 'yes')
        return new Response(null, { status: 204 })
      }
      if (sessionStorage.getItem('test-posted') && init?.method === 'PROPFIND')
        sessionStorage.setItem('test-refresh', 'yes')
      if (url.pathname !== '/dav/work/') return new Response(null, { status: 404 })
      if (init?.method === 'OPTIONS') return new Response(null, { headers: { DAV: 'webdav-push' } })
      if (init?.method === 'PROPFIND')
        return new Response(
          `<multistatus xmlns="DAV:" xmlns:p="https://bitfire.at/webdav-push"><response>
        <href>/dav/work/</href><propstat><prop><p:topic>events</p:topic><p:transports><p:web-push/></p:transports>
        <p:supported-triggers><p:content-update><depth>1</depth></p:content-update></p:supported-triggers>
        </prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`,
          { status: 207 }
        )
      if (init?.method === 'POST') {
        sessionStorage.setItem('test-posted', 'yes')
        return new Response(null, {
          status: 201,
          headers: {
            Location: '/push_subscription/fixture',
            Expires: new Date(Date.now() + 300000).toUTCString(),
          },
        })
      }
      return new Response(null, { status: 404 })
    }
  })
  await page.goto('/settings')
  const section = page.locator('[data-component="desktop-push"]')
  const toggle = section.getByRole('checkbox')
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toBeDisabled()
  await section.getByRole('combobox').selectOption({ label: 'Synthetic / Work' })
  await section.getByLabel('ntfy origin').fill('https://notify.invalid')
  expect(await page.evaluate(() => sessionStorage.getItem('test-posted'))).toBeNull()
  await toggle.check()
  await expect(section.getByRole('status')).toHaveText('Listening for changes')
  await expect(section.getByRole('combobox')).toBeDisabled()
  expect(await page.evaluate(() => JSON.stringify(localStorage).includes('notify.invalid'))).toBe(
    false
  )
  await page.evaluate(() => {
    sessionStorage.removeItem('test-refresh')
    window.dispatchEvent(new Event('fixture-disconnect'))
  })
  await expect(section.getByRole('status')).toContainText('Connection lost')
  await expect(section.getByRole('status')).toHaveText('Listening for changes')
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('test-refresh'))).toBe('yes')
  await toggle.uncheck()
  await expect(section.getByRole('status')).toHaveText('Off')
  expect(await page.evaluate(() => sessionStorage.getItem('test-deleted'))).toBe('yes')
  await page.reload()
  await expect(toggle).not.toBeChecked()
  await expect(section.getByLabel('ntfy origin')).toHaveValue('')
})
