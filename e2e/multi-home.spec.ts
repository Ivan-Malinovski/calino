import { test, expect } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'
import { davRoot, multiHomeResponse } from './fixtures/multi-home'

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
      body: multiHomeResponse(new URL(route.request().url()), route.request().method()),
    })
  )
  await page.goto('/month')
  await page.locator('[data-component="sync-all-calendars"]').click()
  await page.locator('[data-component="calendar-section-toggle"]').click()
  for (const name of ['My calendar', 'Team calendar'])
    await expect(page.getByText(name, { exact: true })).toBeVisible()
})
