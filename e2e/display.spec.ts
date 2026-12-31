import { expect, test } from '@playwright/test'
import { clearState } from './fixtures/localstorage'
import { encryptWithMasterPassword } from '../src/lib/crypto'

test.use({ timezoneId: 'UTC' })
const display = '/agenda?display=true'
const selector = '[data-component="display-agenda"]'
const headers = { 'X-Calino-Allow-Plaintext-Credentials': 'true' }

function calendar(...events: string[][]) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Calino//Test//EN',
    ...events.flatMap(([title, ...fields], index) => [
      'BEGIN:VEVENT',
      `UID:display-${index}`,
      'DTSTAMP:20310131T080000Z',
      `SUMMARY:${title}`,
      ...fields,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

test('a fresh dashboard iframe fits events, has no editing controls and follows midnight', async ({
  page,
  baseURL,
}) => {
  // Leave notices and onboarding undismissed, as on a new kiosk.
  await page.clock.install({ time: new Date('2031-01-31T23:57:00Z') })
  const feed = `${baseURL}/household.ics`
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        webcalSubscriptions: [{ name: 'Household', url: feed }],
      },
    })
  )
  await page.route(feed, (route) =>
    route.fulfill({
      contentType: 'text/calendar',
      body: calendar(
        ['Finished appointment', 'DTSTART:20310131T120000Z', 'DTEND:20310131T130000Z'],
        ['Family day', 'DTSTART;VALUE=DATE:20310131', 'DTEND;VALUE=DATE:20310201'],
        ['Train home', 'DTSTART:20310131T235000Z', 'DTEND:20310201T002000Z', 'LOCATION:Platform 4'],
        ['Collect tickets', 'DTSTART:20310131T235900Z', 'DTEND:20310201T000000Z'],
        [
          'Breakfast',
          'DTSTART:20310201T080000Z',
          'DTEND:20310201T090000Z',
          'RRULE:FREQ=DAILY;COUNT=7',
        ]
      ),
    })
  )
  await page.route('**/widget.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe title="Agenda" width="540" height="425" src="${display}"></iframe>`,
    })
  )
  await page.goto('/widget.html')
  const frame = page.frameLocator('iframe')
  const agenda = frame.locator(selector)
  await expect(agenda.getByText('Collect tickets')).toBeInViewport({ ratio: 1 })
  await expect(agenda.getByText('Platform 4').first()).toBeVisible()
  await expect(agenda.getByText('Family day')).toBeVisible()
  await expect(agenda.getByText('Finished appointment')).toHaveCount(0)
  await expect(agenda.getByText('Breakfast')).toHaveCount(6)
  await expect(agenda.getByText('Now')).toBeVisible()
  await expect(
    frame.locator('[data-component="header"], [data-component="cookie-consent"], button, a')
  ).toHaveCount(0)
  await agenda.getByText('Train home').first().click()
  await page.keyboard.press('n')
  await page.keyboard.press('Control+k')
  await expect(frame.getByRole('dialog')).toHaveCount(0)
  await expect(frame.locator('[data-component="event-preview"]')).toHaveCount(0)
  await page.clock.fastForward('04:00')
  await expect(agenda.getByRole('heading').first()).toContainText('Feb 1')
  await expect(agenda.getByText('Train home')).toHaveCount(1)
  await expect(agenda.getByText('Family day')).toHaveCount(0)
  await expect(agenda.getByText('Collect tickets')).toHaveCount(0)
  await expect(agenda.getByText('Breakfast')).toHaveCount(7)
  await page.goto('/agenda?display=false')
  await expect(page.locator('[data-component="header"]')).toBeVisible()
  await expect(page.locator('[data-component="cookie-consent"]')).toBeVisible()
  await expect(page.locator(selector)).toHaveCount(0)
})

test('the display still requires hosted sign-in and the master password', async ({
  page,
  baseURL,
}) => {
  const password = 'test display master password'
  const url = await encryptWithMasterPassword(`${baseURL}/encrypted.ics`, password)
  await page.route('**/calino.config.json', (route) => {
    if (!route.request().headers().authorization) {
      return route.fulfill({ status: 401, headers: { 'X-Calino-Config-Auth': 'basic' } })
    }
    return route.fulfill({
      json: { version: 1, accounts: [], webcalSubscriptions: [{ name: 'Encrypted', url }] },
    })
  })
  await page.route('**/encrypted.ics', (route) =>
    route.fulfill({ contentType: 'text/calendar', body: calendar() })
  )
  await page.goto(display)
  const dialog = page.getByRole('dialog', { name: 'Connect to hosted configuration' })
  await expect(dialog).toBeVisible()
  await expect(page.locator(selector)).toHaveCount(0)
  await dialog.getByLabel('Username').fill('display')
  await dialog.getByLabel('Sign-in password').fill('download-password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  const unlock = page.locator('#master-password')
  await expect(unlock).toBeVisible()
  await expect(page.locator(selector)).toHaveCount(0)
  await unlock.fill(password)
  await unlock.press('Enter')
  await expect(page.locator(selector)).toContainText('No events today')
})

test('a refused or invalid hosted file does not look like an empty agenda', async ({ page }) => {
  const config = '**/calino.config.json'
  const failures = [
    { status: 403, contentType: 'text/html', body: 'Forbidden' },
    { status: 503, contentType: 'text/html', body: 'Unavailable' },
    {
      json: {
        version: 1,
        webcalSubscriptions: [
          { name: ' ', url: { ciphertext: 'encrypted', iv: 'iv', salt: 'salt' } },
        ],
      },
    },
    {
      json: {
        version: 1,
        credentialMode: 'plaintext',
        webcalSubscriptions: [{ name: 'Private', url: 'https://example.org/family.ics' }],
      },
    },
  ]
  const agenda = page.locator(selector)
  for (const response of failures) {
    await page.route(config, (route) => route.fulfill(response), { times: 1 })
    await page.goto(display)
    await expect(agenda.getByRole('status')).toContainText(
      'Could not load the hosted configuration'
    )
    await expect(agenda).not.toContainText('No events today')
  }

  // An installation without a runtime file can still use the local agenda.
  await page.route(config, (route) => route.fulfill({ status: 404 }))
  await page.reload()
  await expect(agenda).toContainText('No events today')
  await expect(agenda.getByRole('status')).toHaveCount(0)
})

test('the display syncs CalDAV changes while open and after a reload', async ({
  page,
  baseURL,
}) => {
  await page.clock.install({ time: new Date('2031-01-31T10:00:00Z') })
  const url = `${baseURL}/mock-caldav-b/dav/`
  const file = `${url}calendars/userb/personal/display-periodic.ics`
  const put = async (title: string) => {
    const response = await page.request.put(file, {
      headers: { 'Content-Type': 'text/calendar' },
      data: calendar([title, 'DTSTART:20310131T123000Z', 'DTEND:20310131T130000Z']),
    })
    expect(response.ok()).toBe(true)
  }
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        accounts: [{ name: 'Display', url, username: 'userb', password: 'display-test-password' }],
      },
    })
  )
  try {
    await put('Collect groceries')
    await page.goto(display)
    const agenda = page.locator(selector)
    await expect(agenda.getByText('Collect groceries')).toBeVisible()
    await put('Collect medicine')
    await page.clock.fastForward('05:05')
    await expect(agenda.getByText('Collect medicine')).toBeVisible()
    await expect(agenda.getByText('Collect groceries')).toHaveCount(0)
    await put('Collect parcel')
    await page.reload()
    await expect(agenda.getByText('Collect parcel')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    await page.request.delete(file)
  }
})

test('a wall display asks the editing tab to sync CalDAV without taking over', async ({
  page,
  context,
  baseURL,
}) => {
  await clearState(page)
  await page.clock.install({ time: new Date('2031-01-31T10:00:00Z') })
  const url = `${baseURL}/mock-caldav-b/dav/`
  const file = `${url}calendars/userb/personal/display-reader.ics`
  const put = async (name: string) => {
    const response = await page.request.put(file, {
      headers: { 'Content-Type': 'text/calendar' },
      data: calendar([name, 'DTSTART:20310131T123000Z', 'DTEND:20310131T130000Z']).replace(
        'UID:display-0',
        'UID:display-reader'
      ),
    })
    expect(response.ok()).toBe(true)
  }
  await context.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        accounts: [{ name: 'Display', url, username: 'userb', password: 'display-test-password' }],
      },
    })
  )
  try {
    await put('Lunch at noon')
    await page.goto('/month')
    const grid = page.locator('[data-component="calendar-grid"]').first()
    await expect(grid.getByText('Lunch at noon').first()).toBeVisible()
    await page.keyboard.press('c')
    await page.locator('[data-component="event-title-input"]').fill('Open draft')
    const wall = await context.newPage()
    const requests: string[] = []
    wall.on('request', (req) => {
      if (req.url().startsWith(url)) requests.push(req.method())
    })
    await wall.goto(display)
    const agenda = wall.locator(selector)
    await expect(agenda.getByText('Lunch at noon')).toBeVisible()
    await put('Lunch moved')
    await wall.clock.fastForward('05:05')
    await expect(agenda.getByText('Lunch moved')).toBeVisible()
    await expect(agenda.getByText('Lunch at noon')).toHaveCount(0)
    await expect(page.locator('[data-component="tab-draft"]')).toHaveCount(0)
    expect(requests).toEqual([])
  } finally {
    await page.request.delete(file)
  }
})

test('a late DAV server and feed recover on a display without a reload', async ({
  page,
  baseURL,
}) => {
  await page.clock.install({ time: new Date('2031-01-31T10:00:00Z') })
  const url = `${baseURL}/mock-caldav-b/dav/`
  const feed = `${baseURL}/late.ics`
  const file = `${url}calendars/userb/personal/display-recovery.ics`
  let ready = false
  let davAttempts = 0
  let feedAttempts = 0
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        accounts: [{ name: 'Display', url, username: 'userb', password: 'display-test-password' }],
        webcalSubscriptions: [{ name: 'Household', url: feed }],
      },
    })
  )
  // Let the probe succeed, then interrupt discovery before the account exists.
  await page.route(`${url}principals/userb/`, (route) => {
    if (route.request().method() === 'PROPFIND' && !ready) {
      davAttempts++
      return route.abort('failed')
    }
    return route.continue()
  })
  await page.route(feed, (route) => {
    feedAttempts++
    if (!ready) return route.fulfill({ status: 503 })
    return route.fulfill({
      contentType: 'text/calendar',
      body: calendar(['Late feed', 'DTSTART:20310131T140000Z', 'DTEND:20310131T150000Z']),
    })
  })
  try {
    await page.request.put(file, {
      headers: { 'Content-Type': 'text/calendar' },
      data: calendar(['Late DAV', 'DTSTART:20310131T110000Z', 'DTEND:20310131T120000Z']).replace(
        'UID:display-',
        'UID:recovered-'
      ),
    })
    await page.goto('/agenda/?display=true')
    const agenda = page.locator(selector)
    await expect(agenda.getByRole('status')).toHaveText('Sync failed')
    await expect.poll(() => davAttempts).toBeGreaterThan(0)
    await expect.poll(() => feedAttempts).toBe(1)
    await expect(agenda).not.toContainText('No events today')
    const credentialCount = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('calino_caldav_credentials') ?? '[]').length
      )
    expect(await credentialCount()).toBe(0)
    ready = true
    await page.clock.fastForward('05:05')
    await expect(agenda.getByText('Late feed')).toBeVisible()
    await expect(agenda.getByText('Late DAV')).toBeVisible()
    await expect(agenda.getByRole('status')).toHaveCount(0)
    expect(feedAttempts).toBe(2)
    expect(await credentialCount()).toBe(1)
  } finally {
    await page.request.delete(file)
  }
})

test('the display does not retry rejected credentials', async ({ page, baseURL }) => {
  const feed = `${baseURL}/forbidden.ics`
  await page.clock.install()
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        webcalSubscriptions: [{ name: 'Private', url: feed }],
      },
    })
  )
  let attempts = 0
  await page.route(feed, (route) => {
    attempts++
    return route.fulfill({ status: 401 })
  })
  await page.goto(display)
  await expect(page.getByRole('status')).toHaveText('Sync failed')
  await page.clock.fastForward('06:00')
  await expect(page.getByRole('status')).toBeVisible()
  expect(attempts).toBe(1)
})

test('a timed-out feed retries when the browser comes back online', async ({ page, baseURL }) => {
  await page.clock.install({ time: new Date('2031-01-31T10:00:00Z') })
  const feed = `${baseURL}/slow.ics`
  await page.route('**/calino.config.json', (route) =>
    route.fulfill({
      headers,
      json: {
        version: 1,
        credentialMode: 'plaintext',
        webcalSubscriptions: [{ name: 'Slow', url: feed }],
      },
    })
  )
  let attempts = 0
  await page.route(feed, (route) => {
    // Let the browser cancel the first request after the feed timeout.
    if (++attempts === 1) return
    return route.fulfill({
      contentType: 'text/calendar',
      body: calendar(['Recovered feed', 'DTSTART:20310131T140000Z', 'DTEND:20310131T150000Z']),
    })
  })
  await page.goto(display)
  await expect.poll(() => attempts).toBe(1)
  await page.clock.fastForward(16_000)
  await expect(page.getByRole('status')).toHaveText('Sync failed')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByText('Recovered feed')).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(attempts).toBe(2)
})
