/**
 * The TLS client certificate setting is Android-only: on Android the app
 * applies it natively to every request path, while a browser asks the user for
 * a client certificate itself. On web the setting must not appear at all. The
 * Android behaviour is covered by ClientCertificateSettings.test.tsx and needs
 * a device for the native half.
 */

import { test, expect } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test.describe('client certificate setting', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
  })

  test('is hidden on web', async ({ page }) => {
    await page.goto('/settings')
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    await page.getByRole('button', { name: /^\s*Sync\s*$/ }).click()
    await expect(page.locator('[data-component="caldav-settings"]')).toBeVisible()

    await expect(page.locator('[data-component="webcal-subscriptions"]')).toBeVisible()
    await expect(page.locator('[data-component="client-certificate"]')).toHaveCount(0)
    await expect(page.getByText('TLS client certificate')).toHaveCount(0)
  })
})
