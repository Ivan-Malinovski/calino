import { test, expect, type Page } from '@playwright/test'
import { clearState, STORAGE_KEYS } from './fixtures/localstorage'

const announcement = '[data-component="today-announcement"]'
const tab = '[data-component="view-switcher"] [data-view="today"]'
const notice = '[data-component="deployment-update"]'
const previous = ['week', 'month', 'agenda', 'day', 'year', 'todo', 'journal', 'contacts']

test.use({ viewport: { width: 1600, height: 920 } })
async function upgrade(page: Page, version = 4) {
  await clearState(page)
  await page.addInitScript(
    ({ keys, version, previous }) => {
      if (sessionStorage.getItem('upgraded')) return
      sessionStorage.setItem('upgraded', '1')
      localStorage.removeItem(keys.discovery)
      localStorage.setItem(
        keys.settings,
        JSON.stringify({
          version,
          state: {
            hasCompletedOnboarding: true,
            defaultView: 'week',
            ...(version === 4 ? { viewOrder: previous, viewDividerAfter: 'year' } : {}),
          },
        })
      )
    },
    { keys: STORAGE_KEYS, version, previous }
  )
  await page.goto('/')
  await expect(page.locator(announcement)).toBeVisible()
}

test('upgrade keeps the saved order and home view after trying Today', async ({ page }) => {
  await upgrade(page)
  await expect(page).toHaveURL(/\/week$/)
  await expect(page.locator(`${tab} [data-component="today-new"]`)).toBeVisible()
  const order = await page
    .locator('[data-component="view-switcher"] button[data-view]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-view')))
  expect(order).toEqual([...previous.filter((v) => !['journal', 'contacts'].includes(v)), 'today'])
  await expect(page.locator(`${announcement} svg[data-place]`)).toBeVisible()
  await page.locator(announcement).getByRole('button', { name: 'Try Today' }).click()
  await expect(page.locator('[data-component="today-view"]')).toBeVisible()
  await page.goto('/')
  await expect(page).toHaveURL(/\/week$/)
  await expect(page.locator(tab)).toBeVisible()
  await expect(page.locator(announcement)).toHaveCount(0)
  await expect(page.locator('[data-component="today-new"]')).toHaveCount(0)
  await page.goto('/settings?tab=calendar')
  await expect(page.locator('[data-setting="overlap-suggestions"] input')).not.toBeChecked()
  await expect(page.locator('[data-setting="today-startup"] input')).not.toBeChecked()
})

test('skipping releases on mobile keeps Agenda and dismissal survives a downgrade', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await upgrade(page, 1)
  await expect(page).toHaveURL(/\/agenda$/)
  const card = page.locator(announcement)
  await expect(card.getByRole('button', { name: 'Try Today' })).toBeInViewport()
  await card.getByRole('button', { name: 'Close' }).click()
  await page.evaluate((key) => {
    const d = JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(key, JSON.stringify({ ...d, lastSeenVersion: '99.0.0' }))
  }, STORAGE_KEYS.discovery)
  await page.goto('/')
  await expect(page).toHaveURL(/\/agenda$/)
  await expect(card).toHaveCount(0)
  await page.locator('[data-component="nav-more"]').click()
  const tiles = page.locator('[data-component="nav-expanded-grid"] button[data-tile-index]')
  await expect(tiles.last()).toHaveText('Today')
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).lastSeenVersion,
      STORAGE_KEYS.discovery
    )
  ).toBe('99.0.0')
})

test('decline hides only Today; About can restore it without changing startup', async ({
  page,
}) => {
  await upgrade(page)
  await page.locator(announcement).getByRole('button', { name: 'No thanks' }).click()
  await expect(page.locator(tab)).toHaveCount(0)
  await page.goto('/today')
  await expect(page).toHaveURL(/\/week$/)
  await page.goto('/settings?tab=about')
  const about = page.locator('[data-component="whats-new"]')
  await about.locator('summary').last().click()
  await expect(about.getByText(/Set time zones/)).toBeVisible()
  await about.getByRole('button', { name: 'Configure' }).last().click()
  const hints = page.locator('[data-setting="overlap-suggestions"]')
  await expect(hints).toBeInViewport()
  await hints.locator('label').click()
  await page.goto('/settings?tab=about')
  await about.getByRole('button', { name: 'Enable and open' }).click()
  await expect(page.locator('[data-component="today-view"]')).toBeVisible()
  await page.goto('/')
  await expect(page).toHaveURL(/\/week$/)
  await expect(page.locator(announcement)).toHaveCount(0)
  await page.goto('/settings?tab=calendar')
  await expect(hints.locator('input')).toBeChecked()
})

test('clean installation has no promotion and Today never becomes home by itself', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/month$/)
  await expect(page.locator(tab)).toBeAttached()
  await expect(page.locator(announcement)).toHaveCount(0)
  await page.goto('/settings?tab=calendar')
  await expect(page.locator('[data-setting="overlap-suggestions"] input')).toBeChecked()
  await expect(page.locator('[data-setting="today-startup"] input')).not.toBeChecked()
  for (const defaultView of ['today', ['today']]) {
    await page.evaluate(
      ({ key, defaultView }) => localStorage.setItem(
        key,
        JSON.stringify({
          version: 4,
          state: { defaultView, todayStartup: 'false', hasCompletedOnboarding: true },
        })
      ),
      { key: STORAGE_KEYS.settings, defaultView }
    )
    await page.goto('/')
    await expect(page).toHaveURL(/\/month$/)
    await expect(page.locator(announcement)).toHaveCount(0)
  }
})

test('server upgrades are manual, dismissible and do not interrupt a draft', async ({ page }) => {
  await clearState(page)
  let version = '0.1.0'
  await page.route('**/calino-version.json', (route) => route.fulfill({ json: { version } }))
  await page.goto('/month')
  await expect(page.locator(tab)).toBeVisible()
  await expect(page.locator(notice)).toHaveCount(0)
  await page.keyboard.press('c')
  const modal = page.locator('[data-component="modal-card"]')
  await expect(modal).toBeVisible()
  version = '98.0.0'
  const response = page.waitForResponse('**/calino-version.json')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await response
  await expect(page.locator(notice)).toHaveCount(0)
  await expect(modal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(notice)).toContainText(version)
  await page.locator(notice).getByRole('button', { name: 'Close' }).click()
  await expect(page.locator(notice)).toHaveCount(0)
  version = '99.0.0'
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator(notice)).toContainText(version)
  const reload = page.locator(notice).getByRole('button', { name: 'Reload' })
  await page.context().setOffline(true)
  await expect(reload).toBeDisabled()
  await page.context().setOffline(false)
  await expect(reload).toBeEnabled()
  await Promise.all([
    page.waitForEvent('framenavigated', (f) => f === page.mainFrame()),
    reload.click(),
  ])
  await expect(page.locator(tab)).toBeVisible()
})

test('a queued offline change blocks reload even when online', async ({ page }) => {
  await clearState(page)
  await page.addInitScript(() => {
    localStorage.setItem(
      'calino_pending_changes',
      JSON.stringify([
        {
          id: 'queued',
          type: 'delete',
          accountId: 'offline',
          eventId: 'event',
          timestamp: Date.now(),
          retryCount: 0,
        },
      ])
    )
  })
  await page.route('**/calino-version.json', (route) =>
    route.fulfill({ json: { version: '99.0.0' } })
  )
  await page.goto('/month')
  await expect(page.locator(notice)).toContainText('let changes sync')
  await expect(page.locator(notice).getByRole('button', { name: 'Reload' })).toBeDisabled()
})

test('missing lazy view offers manual recovery, not an automatic reload', async ({ page }) => {
  await clearState(page)
  // The production bundle can issue both a modulepreload and an import.
  const chunk = /\/TodayView(?:\.tsx|-[\w-]+\.js)(?:\?.*)?$/
  await page.route(chunk, (route) => route.abort())
  await page.goto('/today')
  const fallback = page.locator('[data-component="chunk-recovery"]')
  await expect(fallback).toBeVisible()
  await page.unroute(chunk)
  await page.route(
    '**/calino-version.json',
    (route) => route.fulfill({ contentType: 'text/html', body: '<html>login</html>' }),
    { times: 1 }
  )
  await fallback.getByRole('button', { name: 'Reload' }).click()
  await expect(fallback).toContainText('Couldn’t reach')
  await fallback.getByRole('button', { name: 'Reload' }).click()
  await expect(page.locator('[data-component="today-view"]')).toBeVisible()
})

test('a missing search chunk leaves the calendar usable and offers recovery', async ({ page }) => {
  await clearState(page)
  await page.route(/\/CommandPalette(?:\.tsx|-[\w-]+\.js)(?:\?.*)?$/, (route) => route.abort())
  await page.goto('/month')
  const grid = page.locator('[data-component="calendar-grid"]').first()
  await expect(grid).toBeVisible()
  await page.keyboard.press('Control+k')
  const fallback = page.locator('[data-component="chunk-recovery"]')
  await expect(fallback).toBeVisible()
  await fallback.getByRole('button', { name: 'Close' }).click()
  await expect(fallback).toHaveCount(0)
  await expect(grid).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(fallback).toBeVisible()
})
