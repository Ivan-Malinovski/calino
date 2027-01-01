import { expect, test, type Page } from '@playwright/test'
import { clearState, seedAccount, STORAGE_KEYS } from './fixtures/localstorage'

// Browser polling controls originally written by tmzhuang in PR #384.
test.use({ timezoneId: 'UTC' })
// The specs share one collection on the mock server.
test.describe.configure({ mode: 'serial' })

const collection = '/dav/calendars/userb/personal/'
const grid = (page: Page) => page.locator('[data-component="calendar-grid"]').first()

async function put(page: Page, baseURL: string, title: string): Promise<void> {
  const response = await page.request.put(`${baseURL}/mock-caldav-b${collection}auto-sync.ics`, {
    headers: { 'Content-Type': 'text/calendar' },
    data: [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Calino//Test//EN',
      'BEGIN:VEVENT',
      'UID:auto-sync',
      'DTSTAMP:20310115T080000Z',
      `SUMMARY:${title}`,
      'DTSTART:20310115T123000Z',
      'DTEND:20310115T130000Z',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n'),
  })
  expect(response.ok()).toBe(true)
}

async function open(page: Page, baseURL: string): Promise<void> {
  await clearState(page)
  await page.clock.install({ time: new Date('2031-01-15T10:00:00Z') })
  await seedAccount(page, {
    id: 'auto-sync-account',
    name: 'Auto sync',
    serverUrl: `${baseURL}/mock-caldav-b/dav/`,
    username: 'userb',
    password: 'pass',
    calendars: [{ name: 'Personal', path: 'calendars/userb/personal/', isDefault: true }],
  })
  await page.goto('/month')
  await expect(grid(page).getByText('Lunch at noon').first()).toBeVisible()
}

async function choose(page: Page, label: string): Promise<void> {
  await page.goto('/settings?tab=caldav')
  await page.getByRole('combobox', { name: 'Automatic sync' }).selectOption({ label })
  await page.goto('/month')
}

test.beforeEach(({ page, baseURL }) => put(page, baseURL!, 'Lunch at noon'))
test.afterEach(async ({ page, baseURL }) => {
  await page.request.delete(`${baseURL}/mock-caldav-b${collection}auto-sync.ics`)
})

test('a change made elsewhere appears without a manual sync', async ({ page, baseURL }) => {
  await open(page, baseURL!)
  await put(page, baseURL!, 'Lunch moved')
  await page.clock.fastForward('05:05')
  await expect(grid(page).getByText('Lunch moved').first()).toBeVisible()
  await expect(grid(page).getByText('Lunch at noon')).toHaveCount(0)
})

test('polling fetches changes and leaves queued writes for manual sync', async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!)
  await page.waitForLoadState('networkidle')
  await put(page, baseURL!, 'Moved remotely')
  // Add the intent during the fetch, after the independent retry tick.
  const path = '/mock-caldav-b' + collection + 'queued-delete.ics'
  const queued = () => page.evaluate(() => localStorage.getItem('calino_pending_changes'))
  let snapshot: string | null = null
  let deletes = 0
  await page.route('**/mock-caldav-b/dav/**', async (route) => {
    const method = route.request().method()
    if (method === 'DELETE') deletes++
    if (method === 'REPORT' && !snapshot) {
      snapshot = await page.evaluate(
        ({ key, href }) => {
          const calendar = JSON.parse(localStorage.getItem(key)!)[0]
          const queue = JSON.stringify([
            {
              id: 'queued-delete',
              eventId: 'gone',
              calendarId: calendar.id,
              type: 'delete-href',
              data: JSON.stringify({ href, etag: '', memberIds: ['gone'] }),
              timestamp: new Date().toISOString(),
              retryCount: 0,
            },
          ])
          localStorage.setItem('calino_pending_changes', queue)
          return queue
        },
        { key: STORAGE_KEYS.caldavCalendars, href: baseURL + path }
      )
    }
    await route.continue()
  })
  await page.clock.fastForward('05:05')
  await expect(grid(page).getByText('Moved remotely').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(snapshot).toBeTruthy()
  expect(await queued()).toBe(snapshot)
  expect(deletes).toBe(0)
  await page.locator('[data-component="sync-all-calendars"]').click()
  await expect.poll(queued).toBe('[]')
  expect(deletes).toBe(1)
})

test('the setting survives a reload and can turn automatic sync off', async ({ page, baseURL }) => {
  await open(page, baseURL!)
  await choose(page, 'Off')
  await expect(grid(page).getByText('Lunch at noon').first()).toBeVisible()
  // The event came from the cache. Let the startup sync finish before counting.
  await page.waitForLoadState('networkidle')
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/mock-caldav-b/')) requests.push(request.method())
  })
  await put(page, baseURL!, 'Lunch moved')
  await page.clock.fastForward('02:00:00')
  await expect(grid(page).getByText('Lunch at noon').first()).toBeVisible()
  expect(requests).toEqual([])

  await choose(page, 'Every 30 minutes')
  await expect(grid(page).getByText('Lunch moved').first()).toBeVisible()
  await put(page, baseURL!, 'Lunch cancelled')
  await page.clock.fastForward('30:05')
  await expect(grid(page).getByText('Lunch cancelled').first()).toBeVisible()
})

test('a refused password is tried once, then left until a manual sync', async ({
  page,
  baseURL,
}) => {
  await open(page, baseURL!)
  let refused = 0
  const dav = '**/mock-caldav-b/dav/**'
  await page.route(dav, (route) => {
    refused++
    return route.fulfill({ status: 401 })
  })
  await page.clock.fastForward('05:05')
  await expect.poll(() => refused).toBeGreaterThan(0)
  const syncAll = page.locator('[data-component="sync-all-calendars"]')
  await expect(syncAll).toBeEnabled()
  await page.waitForTimeout(1000)
  const attempts = refused
  await page.clock.fastForward('20:00')
  await page.waitForTimeout(1000)
  expect(refused).toBe(attempts)

  await page.unroute(dav)
  await put(page, baseURL!, 'Lunch moved')
  await syncAll.click()
  await expect(grid(page).getByText('Lunch moved').first()).toBeVisible()
  await put(page, baseURL!, 'Lunch back on')
  await page.clock.fastForward('05:05')
  await expect(grid(page).getByText('Lunch back on').first()).toBeVisible()
})
