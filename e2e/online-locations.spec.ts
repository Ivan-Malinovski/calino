import { test, expect } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test('online location lookup is explicit and optional; selected place map only loads on click', async ({
  page,
}) => {
  await clearState(page)
  const queries: string[] = []
  let maps = 0
  await page.route('https://api.geoapify.com/**', async (route) => {
    const url = new URL(route.request().url())
    queries.push(url.searchParams.get('text') || '')
    await route.fulfill({
      json: { results: [{ formatted: 'Test Street, Test City', lat: 55.67, lon: 12.56 }] },
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.route('https://tiles.openfreemap.org/**', async (route) => {
    maps++
    await route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#abc' } }],
      },
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.goto('/settings')
  const key = page.getByLabel('Geoapify API key')
  await expect(key).toBeVisible()
  await key.fill('synthetic-key')
  const settings = page.locator('[data-setting="location-search"]')
  await settings.getByRole('button', { name: 'Enable' }).click()
  await expect(settings.getByRole('button', { name: 'Disable' })).toBeVisible()
  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  await page.keyboard.press('c')
  const modal = page.getByRole('dialog')
  const title = modal.locator('[data-component="event-title-input"]')
  await expect(title).toBeFocused()
  await title.fill('Synthetic address event')
  const loc = modal.locator('[data-component="event-location-input"]')
  await loc.fill('https://example.com/meeting')
  await page.waitForTimeout(600)
  expect(queries).toEqual([])
  await loc.fill('Test Street')
  await expect(page.getByRole('option', { name: 'Test Street, Test City' })).toBeVisible()
  await page.getByRole('option', { name: 'Test Street, Test City' }).click()
  await expect(loc).toHaveValue('Test Street, Test City')
  expect(queries).toEqual(['Test Street'])
  await modal.locator('[data-component="modal-save"]').click()
  const card = page
    .locator('[data-component="event-card"]', { hasText: 'Synthetic address event' })
    .first()
  await expect(card).toBeVisible()
  await card.click()
  const preview = page.locator('[data-component="event-preview"]')
  await expect(preview.getByRole('button', { name: /Show map/ })).toBeVisible()
  expect(maps).toBe(0)
  await preview.getByRole('button', { name: /Show map/ }).click()
  await expect(preview.locator('[data-component="location-map-preview"] canvas')).toBeVisible()
  await expect.poll(() => maps).toBeGreaterThan(0)
  await preview.getByRole('button', { name: 'Hide map' }).click()
  await expect(preview.locator('[data-component="location-map-preview"]')).toHaveCount(0)
  expect(queries).toEqual(['Test Street'])

  // A separate event with the same plain text must not borrow this point.
  await page.goto('/settings')
  await settings.getByRole('button', { name: 'Disable' }).click()
  await expect(settings.getByRole('button', { name: 'Disable' })).toHaveCount(0)
  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  await page.keyboard.press('c')
  const manual = page.getByRole('dialog')
  await expect(manual.locator('[data-component="event-title-input"]')).toBeFocused()
  await manual.locator('[data-component="event-title-input"]').fill('Same text other event')
  await manual.locator('[data-component="event-location-input"]').fill('Test Street, Test City')
  await manual.locator('[data-component="modal-save"]').click()
  await page
    .locator('[data-component="event-card"]', { hasText: 'Same text other event' })
    .first()
    .click()
  await expect(preview.getByRole('button', { name: /Show map/ })).toHaveCount(0)
  expect(queries).toEqual(['Test Street'])
})

test('defaults stay offline, stale results and failed lookups do not block entry', async ({
  page,
}) => {
  await clearState(page)
  const queries: string[] = []
  await page.route('https://api.geoapify.com/**', async (route) => {
    const text = new URL(route.request().url()).searchParams.get('text') || ''
    queries.push(text)
    if (text === 'Cancel place') {
      await route.fulfill({
        json: { results: [{ formatted: 'Cancelled location', lat: 55, lon: 12 }] },
        headers: { 'access-control-allow-origin': '*' },
      })
    } else if (text === 'Slow place') {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      await route
        .fulfill({
          json: { results: [{ formatted: 'Stale place', lat: 55, lon: 12 }] },
          headers: { 'access-control-allow-origin': '*' },
        })
        .catch(() => {})
    } else {
      await route.fulfill({
        status: 429,
        body: 'limited',
        headers: { 'access-control-allow-origin': '*' },
      })
    }
  })
  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  await page.keyboard.press('c')
  let modal = page.getByRole('dialog')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  let loc = modal.locator('[data-component="event-location-input"]')
  await loc.fill('Offline street')
  await page.waitForTimeout(650)
  expect(queries).toEqual([])
  await modal.getByRole('button', { name: 'Cancel' }).click()
  await page.goto('/settings')
  await page.getByLabel('Geoapify API key').fill('synthetic-key')
  const settings = page.locator('[data-setting="location-search"]')
  await settings.getByRole('button', { name: 'Enable' }).click()
  await expect(settings.getByRole('button', { name: 'Disable' })).toBeVisible()
  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  await page.keyboard.press('c')
  modal = page.getByRole('dialog')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  await modal.locator('[data-component="event-location-input"]').fill('Cancel place')
  await page.getByRole('option', { name: 'Cancelled location' }).click()
  await modal.getByRole('button', { name: 'Cancel' }).click()
  await page.goto('/settings')
  await expect(settings.getByRole('button', { name: 'Clear saved map locations' })).toHaveCount(0)
  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  await page.keyboard.press('c')
  modal = page.getByRole('dialog')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  await modal.locator('[data-component="event-title-input"]').fill('Manual event')
  loc = modal.locator('[data-component="event-location-input"]')
  await loc.fill('Slow place')
  await expect.poll(() => queries).toContain('Slow place')
  await loc.fill('Manual place')
  await expect(
    modal
      .getByRole('status', { name: '' })
      .filter({ hasText: 'Online location service unavailable' })
  ).toBeVisible()
  await page.waitForTimeout(900)
  await expect(page.getByRole('option', { name: 'Stale place' })).toHaveCount(0)
  await expect(loc).toHaveValue('Manual place')
  await modal.locator('[data-component="modal-save"]').click()
  await expect(
    page.locator('[data-component="event-card"]', { hasText: 'Manual event' }).first()
  ).toBeVisible()
  await page.goto('/settings')
  await settings.getByRole('button', { name: 'Disable' }).click()
  await expect(settings.getByRole('button', { name: 'Disable' })).toHaveCount(0)
})
