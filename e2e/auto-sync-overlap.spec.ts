import { expect, test } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'
test('automatic polling does not start another account during a manual account sync', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  await page.clock.install({ time: new Date('2031-01-15T10:00:00Z') })
  await seedAccount(page, {
    id: 'review384-a',
    name: 'A',
    serverUrl: baseURL + '/mock-caldav-inc/dav/',
    username: 'userc',
    password: 'pass',
    calendars: [{ name: 'Inc Sync', path: 'calendars/userc/inc-sync/', isDefault: true }],
  })
  await seedAccount(page, {
    id: 'review384-b',
    name: 'B',
    serverUrl: baseURL + '/mock-caldav-b/dav/',
    username: 'userb',
    password: 'pass',
    calendars: [{ name: 'Personal', path: 'calendars/userb/personal/', isDefault: true }],
  })
  await page.goto('/month')
  await page.locator('[data-component="calendar-section-toggle"]').click()
  const syncPersonal = page.getByRole('button', { name: 'Sync Personal', exact: true })
  await expect(syncPersonal).toBeVisible()
  await page.waitForLoadState('networkidle')
  let unblock!: () => void
  const gate = new Promise<void>((resolve) => {
    unblock = resolve
  })
  let entered = false
  const received: string[] = []
  await page.route('**/mock-caldav-b/dav/**', async (route) => {
    if (!entered && ['PROPFIND', 'REPORT'].includes(route.request().method())) {
      entered = true
      await gate
    }
    await route.continue()
  })
  page.on('request', (req) => {
    if (req.url().includes('/mock-caldav-inc/') && ['PROPFIND', 'REPORT'].includes(req.method()))
      received.push(req.method())
  })
  try {
    await syncPersonal.click()
    await expect.poll(() => entered).toBe(true)
    received.length = 0
    await page.clock.fastForward('05:05')
    await page.waitForTimeout(1000)
    expect(received).toEqual([])
  } finally {
    unblock()
  }
})
