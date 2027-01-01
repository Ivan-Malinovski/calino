import { expect, test } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'
test('only active writer polls, and follower resumes after actual writer closes', async ({
  page,
  context,
  baseURL,
}) => {
  const now = new Date('2031-01-15T10:00:00Z')
  await clearState(page)
  await page.clock.install({ time: now })
  await seedAccount(page, {
    id: 'writer-384',
    name: 'A',
    serverUrl: baseURL + '/mock-caldav-b/dav/',
    username: 'userb',
    password: 'pass',
    calendars: [{ name: 'Personal', path: 'calendars/userb/personal/', isDefault: true }],
  })
  await page.goto('/month')
  await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  const follower = await context.newPage()
  await follower.clock.install({ time: now })
  await follower.goto('/month')
  await expect(follower.locator('[data-component="calendar-grid"]').first()).toBeVisible()
  await follower.waitForLoadState('networkidle')
  const requests: string[] = []
  follower.on('request', (req) => {
    if (req.url().includes('/mock-caldav-b/') && ['PROPFIND', 'REPORT'].includes(req.method()))
      requests.push(req.method())
  })
  await follower.clock.fastForward('05:05')
  await follower.waitForTimeout(1000)
  expect(requests).toEqual([])
  await page.close()
  // Allow the Web Lock handover and cache reload to complete.
  await follower.waitForTimeout(2000)
  requests.length = 0
  await follower.clock.fastForward('05:15')
  await expect.poll(() => requests.length).toBeGreaterThan(0)
})
