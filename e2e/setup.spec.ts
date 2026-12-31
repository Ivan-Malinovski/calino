import { expect, test } from '@playwright/test'

test.describe('setup page', () => {
  test('scrolls when the wizard is taller than the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 500 })
    await page.goto('/setup')

    const setupPage = page.getByRole('main')
    const addSubscription = page.getByRole('button', { name: 'Add Subscription' })

    await expect(setupPage).toBeVisible()
    await expect(addSubscription).not.toBeInViewport()

    await addSubscription.scrollIntoViewIfNeeded()

    await expect(addSubscription).toBeInViewport()
    expect(await setupPage.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  })
})

test('Docker quick start exports one file and connects with just the sign-in password', async ({
  page,
  baseURL,
}) => {
  const password = 'demo-quick-start-password'
  const feed = `${baseURL}/quick-start-feed.ics?token=private-feed-token`
  const name = 'Quick-start $calendar'
  await page.route(feed, (route) =>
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

  await page.goto('/setup')
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Calendar URL').fill(feed)
  await page.getByRole('button', { name: 'Add Subscription' }).click()
  await page.getByRole('button', { name: /Next/ }).click()
  await page.getByLabel('Master Password').fill(password)
  await page.getByLabel('Confirm Password').fill(password)
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Compose file' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('compose.yaml')
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
  const compose = Buffer.concat(chunks).toString('utf8')
  expect(compose).toContain('CALINO_CONFIG_AUTH_HASH: "$$argon2id')
  expect(compose).toContain('target: /calino/calino.config.json')
  expect(compose).not.toContain(password)
  expect(compose).not.toContain('private-feed-token')
  expect(compose).toContain('Quick-start $$calendar')
  const inlineConfig = compose.split('content: |-\n')[1]
  const config = JSON.parse(inlineConfig.replaceAll('$$', () => '$'))
  expect(config).toMatchObject({
    unlockWithSignIn: true,
    webcalSubscriptions: [{ name }],
  })
  await expect(page.getByText('docker compose up -d', { exact: true })).toBeVisible()

  await page.route('**/calino.config.json', async (route) => {
    const headers = { 'X-Calino-Config-Mode': 'quick-start' }
    const authorization = await route.request().headerValue('authorization')
    if (authorization === `Basic ${Buffer.from(`calino:${password}`).toString('base64')}`) {
      return route.fulfill({ json: config, headers })
    }
    return route.fulfill({ status: 401, headers: { ...headers, 'X-Calino-Config-Auth': 'basic' } })
  })

  await page.goto('/month')
  const signIn = page.getByRole('dialog', { name: 'Connect to hosted configuration' })
  await expect(signIn.getByLabel('Username')).toHaveCount(0)
  await signIn.getByLabel('Sign-in password').fill(password)
  const subscribed = page.waitForResponse(feed)
  await signIn.getByRole('button', { name: 'Sign in', exact: true }).click()
  expect((await subscribed).ok()).toBe(true)
  await expect(signIn).toBeHidden()
  await expect(page.locator('#master-password')).toBeHidden()
  expect(await page.evaluate(() => localStorage.getItem('calino.masterPassword'))).toBeNull()
})

test('plaintext JSON requires a fresh, explicit choice and works on a display', async ({
  page,
  baseURL,
}) => {
  const url = `${baseURL}/mock-caldav-b/dav/`
  const feed = `${baseURL}/display-feed.ics?token=private-feed-token`
  await page.goto('/setup')
  await page.getByLabel('Display name').fill('Display')
  await page.getByLabel('Server URL').fill(url)
  await page.getByLabel('Username').fill('userb')
  await page.getByLabel('Password', { exact: true }).fill('display-test-password')
  await page.getByRole('button', { name: /Connection settings/ }).click()
  await page.getByRole('button', { name: 'Add header' }).click()
  await page.getByLabel('Header 1 name').fill('X-Gateway')
  await page.getByLabel('Header 1 value').fill('display-token')
  await page.getByRole('button', { name: 'Add Account' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Team')
  await page.getByLabel('Calendar URL').fill(feed)
  await page.getByRole('button', { name: 'Add Subscription' }).click()
  await page.getByRole('button', { name: /Next/ }).click()
  const advanced = page.getByRole('button', { name: /Advanced.*Plaintext credentials/ })
  const save = page.getByRole('button', { name: 'Download plaintext JSON' })
  const consent = page.getByRole('checkbox', { name: /without encryption/ })
  await expect(save).toHaveCount(0)
  await page.getByLabel('Master Password').fill('never-include-this')
  await advanced.click()
  await expect(page.getByText(/Anyone who can read this file/)).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveText(['Display', 'Team'])
  await expect(page.getByRole('button', { name: 'Download Compose file' })).toHaveCount(0)
  await expect(save).toBeDisabled()
  await consent.check()
  await page.getByRole('button', { name: /Back/ }).click()
  await expect(page.getByLabel('Master Password')).toBeEmpty()
  await advanced.click()
  await expect(consent).not.toBeChecked()
  await expect(save).toBeDisabled()
  await consent.check()
  const downloading = page.waitForEvent('download')
  await save.click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('calino.config.json')
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
  const config = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  expect(config).toEqual({
    version: 1,
    credentialMode: 'plaintext',
    accounts: [
      {
        name: 'Display',
        url,
        username: 'userb',
        password: 'display-test-password',
        headers: { 'X-Gateway': 'display-token' },
      },
    ],
    webcalSubscriptions: [{ name: 'Team', url: feed, refreshIntervalMinutes: 60 }],
  })
  await expect(page.getByText(/Downloads are disabled by default/)).toBeVisible()
  await expect(page.getByText('CALINO_ALLOW_PLAINTEXT_CREDENTIALS=true')).toBeVisible()
  await expect(page.getByText('/agenda?display=true')).toBeVisible()
  await expect(page.getByText(/--build/)).toHaveCount(0)
  await page.getByRole('button', { name: /Start Over/ }).click()
  await expect(page.getByLabel('Server URL')).toBeEmpty()
  await expect(page.getByRole('button', { name: /Next|Remove Display|Remove Team/ })).toHaveCount(0)
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({ json: config, headers: { 'X-Calino-Allow-Plaintext-Credentials': 'true' } })
  )
  await page.route(feed, (route) =>
    route.fulfill({
      contentType: 'text/calendar',
      body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n',
    })
  )
  const dav = page.waitForRequest(
    (req) =>
      req.method() === 'PROPFIND' &&
      req.url().startsWith(url) &&
      req.headers()['x-gateway'] === 'display-token'
  )
  const subscribed = page.waitForResponse(feed)
  await page.goto('/agenda?display=true')
  await Promise.all([dav, subscribed])
  await expect(page.locator('[data-component="display-agenda"]')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('setup rejects an invalid plaintext subscription without disclosing its URL in the error', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.goto('/setup/')
  await page.getByLabel('Name', { exact: true }).fill('Team')
  await page.getByLabel('Calendar URL').fill('ftp://example.org/private.ics')
  await page.getByRole('button', { name: 'Add Subscription' }).click()
  await page.getByRole('button', { name: /Next/ }).click()
  await page.getByRole('button', { name: /Advanced.*Plaintext credentials/ }).click()
  await expect(page.getByRole('alert')).toContainText('Check the names, URLs')
  await expect(page.getByRole('main')).not.toContainText('private.ics')
  const notice = page.locator('[data-component="cookie-consent"]')
  await expect(notice).toHaveCount(1)
  await expect(notice).toBeVisible()
  const download = page.getByRole('button', { name: 'Download plaintext JSON' })
  expect((await notice.boundingBox())!.y).toBeGreaterThan((await download.boundingBox())!.y)
  await page.getByRole('checkbox', { name: /without encryption/ }).check()
  await expect(page.getByRole('button', { name: 'Download plaintext JSON' })).toBeDisabled()
})
