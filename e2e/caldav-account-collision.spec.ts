import { test, expect } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test('a second login discovering the same CalDAV calendars leaves the first account intact', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: /^Sync$/ }).click()
  const dialog = page.getByRole('dialog', { name: /add caldav account/i })
  const connect = async (username: string) => {
    await page.getByText('Add calendar account').click()
    await dialog.getByLabel('Server URL').fill(`${baseURL}/mock-caldav/`)
    await dialog.getByLabel('Username').fill(username)
    await dialog.getByLabel('Password').fill('pass')
    await dialog.getByLabel(/display name/i).fill(username)
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  }

  await connect('alice')
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await connect('bob')
  await expect(dialog).toContainText(/another account/i)
  await page.reload()
  await page.getByRole('button', { name: /^Sync$/ }).click()
  const rows = page.locator('[data-component="account-row"]')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('alice')
})
