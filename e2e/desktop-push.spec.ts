import { expect } from '@playwright/test'
import {
  collection,
  openPushSettings,
  openStreams,
  PROVIDER,
  seedPushAccount,
  setPush,
  test,
} from './fixtures/push'
import { clearState } from './fixtures/localstorage'

// The same feature as push.spec.ts through the desktop app's native stream.
// Only Tauri's command boundary is simulated.
test('desktop push uses one native stream per account and comes back after a restart', async ({
  page,
  server,
}) => {
  await clearState(page)
  await seedPushAccount(page, 'a', 'Office', ['work', 'team'])
  await seedPushAccount(page, 'b', 'Private', ['home'])
  await server.install({ native: true })
  await openPushSettings(page)
  const section = page.locator('[data-component="push-settings"]')
  const office = section.getByRole('checkbox', { name: 'Push updates for Office' })
  await expect(office).not.toBeChecked()
  await section.getByLabel('ntfy server').fill(PROVIDER)
  expect(server.posts).toEqual([])
  await setPush(page, 'Office', true)
  await setPush(page, 'Private', true)
  await expect(section).toContainText('On for 2 of 2 calendars.')
  await expect(section).toContainText('On for 1 of 1 calendars.')
  expect(await openStreams(page)).toBe(2)

  await server.disconnect(page)
  await expect(section).toContainText('Connection lost')
  await expect(section).toContainText('On for 2 of 2 calendars.')

  await page.goto('/month')
  const grid = page.locator('[data-component="calendar-grid"]').first()
  await expect(grid).toBeVisible()
  await expect.poll(() => openStreams(page)).toBe(2)
  await page.waitForTimeout(2000)
  const title = `Pushed to desktop ${Math.random().toString(36).slice(2, 8)}`
  await server.addEvent('b', 'home', title)
  await server.notify(page, collection('b', 'home'))
  await expect(grid.getByText(title).first()).toBeVisible()
  expect(server.posts).toHaveLength(3)

  await openPushSettings(page)
  await setPush(page, 'Office', false)
  await setPush(page, 'Private', false)
  await expect.poll(() => server.registrations.size).toBe(0)
  await expect.poll(() => openStreams(page)).toBe(0)
  await page.reload()
  await expect(office).not.toBeChecked()
  expect(server.posts).toHaveLength(3)
})
