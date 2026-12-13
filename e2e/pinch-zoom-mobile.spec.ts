import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
})

/** Two-finger pinch on the element that holds the grid, spread 80 → 160. */
async function pinchOut(page: Page, selector: string): Promise<void> {
  await page.locator(selector).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const y = box.top + box.height / 2
    const mid = box.left + box.width / 2
    const touch = (id: number, x: number): Touch =>
      new Touch({ identifier: id, target: el, clientX: x, clientY: y })
    const fire = (type: string, xs: [number, number]): void => {
      const touches = [touch(0, xs[0]), touch(1, xs[1])]
      el.dispatchEvent(
        new TouchEvent(type, {
          touches,
          targetTouches: touches,
          changedTouches: touches,
          bubbles: true,
          cancelable: true,
        })
      )
    }
    fire('touchstart', [mid - 40, mid + 40])
    fire('touchmove', [mid - 80, mid + 80])
    fire('touchend', [mid - 80, mid + 80])
  })
}

test('pinch scales the month rows on touch', async ({ page }) => {
  await clearState(page)
  await page.goto('/month')
  const grid = page.locator('[data-component="calendar-grid"]')
  await expect(grid).toBeVisible()
  // The last cell is in a future week; past weeks stay compact by design.
  const read = () =>
    page
      .locator('[data-date]')
      .last()
      .evaluate((el) => el.getBoundingClientRect().height)
  const before = await read()

  await pinchOut(page, '[data-component="calendar-grid"]')

  await expect.poll(read).toBeGreaterThan(before)
})

test('pinch scales the day hour grid on touch', async ({ page }) => {
  await clearState(page)
  await page.goto('/day')
  const day = page.locator('div[style*="--hour-height"]').first()
  await expect(day).toBeVisible()
  const read = () =>
    day.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--hour-height')))
  const before = await read()

  await day.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const y = box.top + box.height / 2
    const mid = box.left + box.width / 2
    const touch = (id: number, x: number): Touch =>
      new Touch({ identifier: id, target: el, clientX: x, clientY: y })
    const fire = (type: string, xs: [number, number]): void => {
      const touches = [touch(0, xs[0]), touch(1, xs[1])]
      el.dispatchEvent(
        new TouchEvent(type, {
          touches,
          targetTouches: touches,
          changedTouches: touches,
          bubbles: true,
          cancelable: true,
        })
      )
    }
    fire('touchstart', [mid - 40, mid + 40])
    fire('touchmove', [mid - 80, mid + 80])
    fire('touchend', [mid - 80, mid + 80])
  })

  await expect.poll(read).toBeGreaterThan(before)
})
