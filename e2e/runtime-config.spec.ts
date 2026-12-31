import { expect, test, type Page } from '@playwright/test'
import { encryptWithMasterPassword } from '../src/lib/crypto'
import { clearState } from './fixtures/localstorage'

const masterPassword = 'test runtime config unlock'

async function openQuickSettings(page: Page) {
  await page.goto('/month')
  await page
    .locator('[data-component="header"]')
    .getByRole('button', { name: 'Settings', exact: true })
    .hover()
  await expect(page.locator('[data-component="theme-mode-group"]')).toBeVisible()
}

async function configFor(url: string, name: string, password: string, gateway: string) {
  const encrypt = (value: string) => encryptWithMasterPassword(value, masterPassword)
  const [server, username, secret, header] = await Promise.all([
    encrypt(url),
    encrypt('user'),
    encrypt(password),
    encrypt(gateway),
  ])
  return {
    version: 1,
    accounts: [{ name, url: server, username, password: secret, headers: { 'X-Gateway': header } }],
  }
}

test('a mounted config provisions and rotates a CalDAV account after reload', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  const url = `${baseURL}/mock-caldav/dav/`
  let current = await configFor(url, 'Mounted calendar', 'first-password', 'first-gateway')
  let loads = 0
  await page.route('**/calino.config.json', (route) => {
    loads++
    return route.fulfill({ json: current, headers: { 'Cache-Control': 'no-store' } })
  })

  const unlock = page.locator('#master-password')
  const account = (name: string) =>
    page.locator('[data-component="connected-accounts"]').getByText(name, { exact: true })
  const storedAccountIds = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem('calino_caldav_accounts') ?? '[]').map(
        (entry: { id: string }) => entry.id
      )
    )

  await page.goto('/settings?tab=caldav')
  await expect(unlock).toBeVisible()
  await unlock.fill(masterPassword)
  await unlock.press('Enter')
  await expect(account('Mounted calendar')).toBeVisible()
  const ids = await storedAccountIds()
  expect(ids).toHaveLength(1)
  expect(loads).toBe(1)

  current = await configFor(url, 'Rotated calendar', 'second-password', 'second-gateway')
  await page.reload()
  await expect(account('Rotated calendar')).toBeVisible()
  const rotatedConnection = page.waitForRequest(
    async (request) =>
      request.method() === 'PROPFIND' &&
      request.url().startsWith(url) &&
      request.headers()['x-gateway'] === 'second-gateway' &&
      (await request.headerValue('authorization')) ===
        `Basic ${Buffer.from('user:second-password').toString('base64')}`
  )
  await page.getByRole('button', { name: 'Test connection for Rotated calendar' }).click()
  await rotatedConnection
  await expect(unlock).toBeHidden()
  expect(await storedAccountIds()).toEqual(ids)
  expect(loads).toBe(2)
  await openQuickSettings(page)
  await expect(page.getByRole('button', { name: 'Lock Calino' })).toBeVisible()
})

test('a config containing only an encrypted webcal feed can be unlocked', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  const url = `${baseURL}/configured-feed.ics`
  const encryptedUrl = await encryptWithMasterPassword(url, masterPassword)
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      json: {
        version: 1,
        webcalSubscriptions: [{ name: 'Mounted feed', url: encryptedUrl }],
      },
    })
  )
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/calendar',
      body: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Calino//Test//EN',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    })
  )
  await page.goto('/month')
  const unlock = page.locator('#master-password')
  await expect(unlock).toBeVisible()
  const feed = page.waitForResponse(url)
  await unlock.fill(masterPassword)
  await page.getByRole('button', { name: 'Unlock', exact: true }).click()
  expect((await feed).ok()).toBe(true)
  await expect(unlock).toBeHidden()

  const calendars = page.locator('[data-component="calendar-section-toggle"]')
  if ((await calendars.getAttribute('aria-expanded')) !== 'true') await calendars.click()
  await expect(page.getByText('Mounted feed', { exact: true })).toBeVisible()
})

test('hosted config sign-in downloads and unlocks the config without leaving Calino', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  const config = await configFor(
    `${baseURL}/mock-caldav/dav/`,
    'Private config calendar',
    'dav-password',
    'test-gateway'
  )
  await page.route('**/calino.config.json', async (route) => {
    const authorization = await route.request().headerValue('authorization')
    if (authorization !== `Basic ${Buffer.from('fixture:download-password').toString('base64')}`) {
      return route.fulfill({ status: 401, headers: { 'X-Calino-Config-Auth': 'basic' } })
    }
    return route.fulfill({ json: config })
  })

  await page.goto('/settings?tab=caldav')
  const dialog = page.getByRole('dialog', { name: 'Connect to hosted configuration' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Username')).toBeFocused()
  await dialog.getByRole('button', { name: 'Continue without it' }).click()
  await expect(dialog).toBeHidden()

  await page.getByRole('button', { name: 'Connect to hosted configuration' }).click()
  await dialog.getByLabel('Username').fill('fixture')
  await dialog.getByLabel('Sign-in password').fill('wrong-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('The username or password is incorrect.')
  await expect(dialog.getByLabel('Sign-in password')).toBeEmpty()

  await dialog.getByLabel('Sign-in password').fill('download-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL('/settings?tab=caldav')

  const unlock = page.locator('#master-password')
  await expect(unlock).toBeVisible()
  await unlock.fill(masterPassword)
  await unlock.press('Enter')
  await expect(
    page
      .locator('[data-component="connected-accounts"]')
      .getByText('Private config calendar', { exact: true })
  ).toBeVisible()

  expect(
    await page.evaluate(
      () =>
        JSON.stringify(localStorage).includes('download-password') ||
        JSON.stringify(sessionStorage).includes('download-password')
    )
  ).toBe(false)
})

test('a refused config after sign-in reports a load error', async ({ page }) => {
  await clearState(page)
  await page.route('**/calino.config.json', (route) =>
    route.fulfill(
      route.request().headers().authorization
        ? { status: 403 }
        : { status: 401, headers: { 'X-Calino-Config-Auth': 'basic' } }
    )
  )
  await page.goto('/month')
  const dialog = page.getByRole('dialog', { name: 'Connect to hosted configuration' })
  await dialog.getByLabel('Username').fill('display')
  await dialog.getByLabel('Sign-in password').fill('fixture-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText(
    'Could not load the hosted configuration. Try again.'
  )
})

test('one hosted instance provisions different calendars in separate browser profiles', async ({
  page,
  browser,
  baseURL,
}) => {
  const users = {
    alice: await configFor(
      `${baseURL}/mock-caldav/dav/`,
      'Alice calendar account',
      'alice-dav',
      'alice-gateway'
    ),
    bob: await configFor(
      `${baseURL}/mock-caldav-b/dav/`,
      'Bob calendar account',
      'bob-dav',
      'bob-gateway'
    ),
  }
  const configure = async (profile: typeof page) => {
    await clearState(profile)
    await profile.route('**/calino.config.json', async (route) => {
      const authorization = await route.request().headerValue('authorization')
      const user = (['alice', 'bob'] as const).find(
        (username) =>
          authorization ===
          `Basic ${Buffer.from(`${username}:download-password`).toString('base64')}`
      )
      const headers = { 'X-Calino-Config-Mode': 'per-user' }
      if (!user) {
        return route.fulfill({
          status: 401,
          headers: { ...headers, 'X-Calino-Config-Auth': 'basic' },
        })
      }
      return route.fulfill({
        headers: { ...headers, 'X-Calino-Config-User': user },
        json: users[user],
      })
    })
  }

  const signIn = async (profile: typeof page, username: string) => {
    const dialog = profile.getByRole('dialog', { name: 'Connect to hosted configuration' })
    await dialog.getByLabel('Username').fill(username)
    await dialog.getByLabel('Sign-in password').fill('download-password')
    await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  const unlock = async (profile: typeof page) => {
    const input = profile.locator('#master-password')
    await input.fill(masterPassword)
    await input.press('Enter')
  }
  const accounts = (profile: typeof page) =>
    profile.locator('[data-component="connected-accounts"]')

  await configure(page)
  await page.goto('/settings?tab=caldav')
  await expect(page.getByRole('button', { name: 'Continue without it' })).toHaveCount(0)
  await expect(accounts(page)).toHaveCount(0)
  await signIn(page, 'alice')
  await unlock(page)
  await expect(accounts(page).getByText('Alice calendar account')).toBeVisible()

  await page.reload()
  await expect(accounts(page)).toHaveCount(0)
  await signIn(page, 'bob')
  await expect(page.getByRole('alert')).toContainText('Open Calino in a separate browser profile.')
  await expect(accounts(page)).toHaveCount(0)

  const secondContext = await browser.newContext({ baseURL })
  try {
    const bob = await secondContext.newPage()
    await configure(bob)
    await bob.goto('/settings?tab=caldav')
    await signIn(bob, 'bob')
    await unlock(bob)
    await expect(accounts(bob).getByText('Bob calendar account')).toBeVisible()
    await expect(accounts(bob).getByText('Alice calendar account')).toHaveCount(0)
  } finally {
    await secondContext.close()
  }

  await signIn(page, 'alice')
  await expect(accounts(page).getByText('Alice calendar account')).toBeVisible()
  await expect(accounts(page).getByText('Bob calendar account')).toHaveCount(0)
})

test('an opted-in dashboard connects with no master password and shows the exposure in settings', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  const url = `${baseURL}/mock-caldav/dav/`
  const feed = `${baseURL}/dashboard.ics`
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers: { 'X-Calino-Allow-Plaintext-Credentials': 'true' },
      json: {
        version: 1,
        credentialMode: 'plaintext',
        accounts: [
          {
            name: 'Family',
            url,
            username: 'display',
            password: 'fixture-pass',
            headers: { 'X-Gateway': 'fixture-header' },
          },
        ],
        webcalSubscriptions: [{ name: 'Household feed', url: feed }],
      },
    })
  )
  await page.route(feed, (route) =>
    route.fulfill({
      contentType: 'text/calendar',
      body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Calino//Test//EN\r\nEND:VCALENDAR\r\n',
    })
  )
  const dav = page.waitForRequest(
    async (request) =>
      request.method() === 'PROPFIND' &&
      request.url().startsWith(url) &&
      request.headers()['x-gateway'] === 'fixture-header' &&
      (await request.headerValue('authorization')) ===
        `Basic ${Buffer.from('display:fixture-pass').toString('base64')}`
  )
  const subscribed = page.waitForResponse(feed)
  await page.goto('/settings?tab=caldav')
  const section = page.locator('[data-component="connected-accounts"]')
  await expect(section.getByText('Family', { exact: true })).toBeVisible()
  await dav
  expect((await subscribed).ok()).toBe(true)
  await expect(section.getByRole('note')).toContainText('plaintext credentials')
  const stored = await page.evaluate(() => localStorage.getItem('calino_caldav_credentials'))
  expect(stored).toBeTruthy()
  expect(stored).not.toContain('fixture-pass')
  expect(stored).not.toContain('fixture-header')
  await expect(page.locator('#master-password')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('calino.masterPassword'))).toBeNull()

  await openQuickSettings(page)
  await expect(page.getByRole('button', { name: 'Lock Calino' })).toHaveCount(0)
  await expect(page.locator('#master-password')).toHaveCount(0)
})

test('the JSON flag alone cannot provision a plaintext account', async ({ page, baseURL }) => {
  await clearState(page)
  let attempted = false
  page.on('request', (request) => {
    if (request.url().includes('/mock-caldav/')) attempted = true
  })
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      json: {
        version: 1,
        credentialMode: 'plaintext',
        accounts: [
          {
            name: 'Disabled',
            url: `${baseURL}/mock-caldav/dav/`,
            username: 'display',
            password: 'fixture',
          },
        ],
      },
    })
  )
  await page.goto('/settings?tab=caldav')
  await expect(page.locator('[data-component="connected-accounts"]')).toBeVisible()
  await expect(page.locator('[data-component="account-row"]')).toHaveCount(0)
  await expect(page.locator('#master-password')).toHaveCount(0)
  expect(attempted).toBe(false)
})
