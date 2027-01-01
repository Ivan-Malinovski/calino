import { test, expect } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'
import { davRoot, metadataResponse } from './fixtures/multi-home'

test('sync shows calendars from both personal and group homes', async ({ page, baseURL }) => {
  await clearState(page)
  await seedAccount(page, {
    id: 'multi-home',
    name: 'Group account',
    serverUrl: baseURL + davRoot,
    username: 'me',
    password: 'test',
  })
  await page.route(/\/(multi-dav|people|homes|\.well-known)\//, (route) =>
    route.fulfill({
      status: 207,
      contentType: 'application/xml',
      body: metadataResponse(
        new URL(route.request().url()),
        route.request().method(),
        route.request().postData() ?? ''
      ),
    })
  )
  await page.route('**/*Feed.ics', (route) =>
    route.fulfill({
      contentType: 'text/calendar',
      body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n',
    })
  )
  await page.goto('/month')
  const sync = page.locator('[data-component="sync-all-calendars"]')
  await sync.click()
  await page.locator('[data-component="calendar-section-toggle"]').click()
  for (const name of ['My calendar', 'Team calendar', 'TeamFeed', 'PersonalFeed'])
    await expect(page.getByText(name, { exact: true })).toBeVisible()
  const groupOwner = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('calino_caldav_calendars') ?? '[]').find(
          (cal: { name: string }) => cal.name === 'Team calendar'
        )?.owner?.email
    )
  await expect.poll(groupOwner).toBe('group@example.test')

  await expect(sync).toBeEnabled()
  const failed = new Set<string>()
  await page.route('**/homes/team/', (route) => {
    const body = route.request().postData() ?? ''
    const property = ['cs:source', 'd:owner'].find((name) => body.includes(name))
    if (!property) return route.fallback()
    failed.add(property)
    return route.fulfill({ status: 503 })
  })
  await sync.click()
  await expect.poll(() => failed.size).toBe(2)
  await expect(sync).toBeEnabled()
  await expect(page.getByText('TeamFeed', { exact: true })).toBeVisible()
  expect(await groupOwner()).toBe('group@example.test')
})
