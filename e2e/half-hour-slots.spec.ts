/**
 * Time-grid slots are half-hour targets: hovering highlights only the 30-minute
 * half under the pointer (like Google Calendar), and clicking there starts the
 * quick-create at that half instead of the top of the hour.
 */
import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

const NOW = new Date('2026-09-23T12:00:00')

async function pointInCell(
  page: Page,
  selector: string,
  fraction: number
): Promise<{ x: number; y: number }> {
  const cell = page.locator(selector).first()
  await cell.scrollIntoViewIfNeeded()
  const box = (await cell.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height * fraction }
}

async function backgroundAt(page: Page, x: number, y: number): Promise<string> {
  return page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y)
      return el ? getComputedStyle(el).backgroundColor : ''
    },
    { x, y }
  )
}

test.describe('time grid — 30-minute slots', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
    await page.clock.setFixedTime(NOW)
  })

  test('hover highlights only the half-hour under the pointer', async ({ page }) => {
    await page.goto('/day')
    await expect(page.locator('[data-component="day-grid"]')).toBeVisible()

    const bottom = await pointInCell(page, '[data-hour="12:00"]', 0.75)
    await page.mouse.move(bottom.x, bottom.y)

    await expect.poll(() => backgroundAt(page, bottom.x, bottom.y)).not.toBe('rgba(0, 0, 0, 0)')

    const top = await pointInCell(page, '[data-hour="12:00"]', 0.25)
    await page.mouse.move(top.x, top.y)

    // The bottom half is no longer hovered, so its highlight clears while the
    // top half takes the highlight — proof the hover target is 30 minutes.
    await expect.poll(() => backgroundAt(page, bottom.x, bottom.y)).toBe('rgba(0, 0, 0, 0)')
    await expect.poll(() => backgroundAt(page, top.x, top.y)).not.toBe('rgba(0, 0, 0, 0)')
  })

  test('clicking the lower half opens quick-create at :30', async ({ page }) => {
    await page.goto('/day')
    await expect(page.locator('[data-component="day-grid"]')).toBeVisible()

    const lower = await pointInCell(page, '[data-hour="12:00"]', 0.75)
    await page.mouse.click(lower.x, lower.y)

    const modal = page.locator('[data-component="modal-card"]')
    await expect(modal).toBeVisible()
    await expect(modal.locator('[data-component="event-start-time"]')).toHaveValue('12:30')
  })

  test('week view uses the same half-hour slot on click', async ({ page }) => {
    await page.goto('/week')
    await expect(page.locator('[data-component="week-grid"]').first()).toBeVisible()

    const cell = '[data-date="2026-09-23"][data-hour="12:00"]'
    const upper = await pointInCell(page, cell, 0.25)
    await page.mouse.click(upper.x, upper.y)

    const modal = page.locator('[data-component="modal-card"]')
    await expect(modal).toBeVisible()
    await expect(modal.locator('[data-component="event-start-time"]')).toHaveValue('12:00')
  })
})
