import { test, expect } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test('privacy policy discloses optional location services without contacting them', async ({
  page,
}) => {
  await clearState(page)
  const providerRequests: string[] = []
  page.on('request', (request) => {
    if (/(?:geoapify\.com|openfreemap\.org)$/.test(new URL(request.url()).hostname))
      providerRequests.push(request.url())
  })
  await page.goto('/privacy')
  const policy = page.locator('[data-component="privacy-location-services"]')
  await expect(
    policy.getByRole('heading', { name: /Online Address Search and Map Previews/ })
  ).toBeVisible()
  await expect(policy).toContainText('off by default')
  await expect(policy).toContainText('API key')
  await expect(policy).toContainText('IP address')
  await expect(policy).toContainText('not exported or synced')
  await expect(policy).toContainText('clear saved map locations')
  await expect(policy).toContainText('does not request your device’s current location')
  await expect(policy.getByRole('link', { name: 'Geoapify' })).toHaveAttribute(
    'href',
    'https://www.geoapify.com/privacy-policy/'
  )
  await expect(policy.getByRole('link', { name: 'OpenFreeMap' })).toHaveAttribute(
    'href',
    'https://openfreemap.org/privacy/'
  )
  await expect(page.getByRole('heading', { name: '7. Contact' })).toBeAttached()
  await expect(page.getByText('Last updated: January 2027')).toBeVisible()
  await page.waitForTimeout(600) // Includes the location picker’s debounce interval.
  expect(providerRequests).toEqual([])
})

test('localized policy renders its own translated location section and same provider links', async ({
  page,
}) => {
  await clearState(page)
  await page.goto('/privacy')
  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('calino-settings') || '{"state":{}}')
    settings.state.language = 'da'
    localStorage.setItem('calino-settings', JSON.stringify(settings))
  })
  await page.reload()
  const policy = page.locator('[data-component="privacy-location-services"]')
  await expect(
    policy.getByRole('heading', { name: '6. Online adressesøgning og kortvisning (valgfrit)' })
  ).toBeVisible()
  await expect(policy).toContainText('slået fra som standard')
  await expect(policy.getByRole('link', { name: 'Geoapify' })).toHaveAttribute(
    'href',
    'https://www.geoapify.com/privacy-policy/'
  )
  await expect(policy.getByRole('link', { name: 'OpenFreeMap' })).toHaveAttribute(
    'href',
    'https://openfreemap.org/privacy/'
  )
  await expect(page.getByRole('heading', { name: '7. Kontakt' })).toBeAttached()
})
