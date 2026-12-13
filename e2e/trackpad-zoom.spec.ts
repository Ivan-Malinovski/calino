import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

// A two-finger trackpad pinch reaches the page in two shapes: Chromium and
// Firefox synthesize `wheel` with ctrlKey, Safari sends WebKit gesture events
// instead. Both must drive the same view zoom.

const HOUR_CELL = '[data-hour]'
const WEEK_GRID = '[data-component="week-grid"]'
const DAY_GRID = '[data-component="day-grid"]'
const MONTH_GRID = '[data-component="calendar-grid"]'
const MONTH_CELL = '[data-date]'

/** Centre of an hour cell that is fully on screen, below any sticky header. */
async function hourCellPoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const cell = Array.from(document.querySelectorAll<HTMLElement>('[data-hour]')).find((el) => {
      const rect = el.getBoundingClientRect()
      return rect.top > innerHeight * 0.2 && rect.bottom < innerHeight && rect.width > 0
    })
    if (!cell) throw new Error('no hour cell in view')
    const rect = cell.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
}

/** The ctrl+wheel a trackpad pinch produces in Chromium and Firefox. */
async function ctrlWheel(page: Page, point: { x: number; y: number }, deltaY: number): Promise<void> {
  await page.evaluate(({ x, y, deltaY }) => {
    document.elementFromPoint(x, y)!.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
      })
    )
  }, { ...point, deltaY })
}

/** WebKit's gesture events, which Safari sends for a trackpad pinch. */
async function webkitPinch(
  page: Page,
  point: { x: number; y: number },
  ratio: number
): Promise<void> {
  await page.evaluate(({ x, y, ratio }) => {
    const target = document.elementFromPoint(x, y)!
    const fire = (type: string, scale: number): void => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'scale', { value: scale })
      target.dispatchEvent(event)
    }
    fire('gesturestart', 1)
    fire('gesturechange', ratio)
    fire('gestureend', ratio)
  }, { ...point, ratio })
}

const boxHeight = (page: Page, selector: string, index = 0): Promise<number> =>
  page
    .locator(selector)
    .nth(index)
    .evaluate((el) => el.getBoundingClientRect().height)

/** Overrides the month event limit clearState seeds, e.g. 0 for adaptive rows. */
async function setMonthEventLimit(page: Page, limit: number): Promise<void> {
  await page.addInitScript((value) => {
    const raw = localStorage.getItem('calino-settings')
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 1 }
    parsed.state = { ...(parsed.state ?? {}), monthViewEventLimit: value }
    localStorage.setItem('calino-settings', JSON.stringify(parsed))
  }, limit)
}

test.describe('Trackpad zoom', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
  })

  test('ctrl+scroll zooms the week timeline', async ({ page }) => {
    await page.goto('/week')
    await expect(page.locator(WEEK_GRID).first()).toBeVisible()
    const before = await boxHeight(page, WEEK_GRID)

    for (let i = 0; i < 2; i++) {
      await ctrlWheel(page, await hourCellPoint(page), -100)
    }

    await expect.poll(() => boxHeight(page, WEEK_GRID)).toBeGreaterThan(before * 1.1)
  })

  test('Safari pinch gesture zooms the week timeline', async ({ page }) => {
    await page.goto('/week')
    await expect(page.locator(WEEK_GRID).first()).toBeVisible()
    const before = await boxHeight(page, WEEK_GRID)

    await webkitPinch(page, await hourCellPoint(page), 1.2)

    await expect.poll(() => boxHeight(page, WEEK_GRID)).toBeGreaterThan(before * 1.1)
  })

  test('Safari pinch gesture zooms the day timeline', async ({ page }) => {
    await page.goto('/day')
    await expect(page.locator(DAY_GRID)).toBeVisible()
    const before = await boxHeight(page, HOUR_CELL)

    await webkitPinch(page, await hourCellPoint(page), 1.2)

    await expect.poll(() => boxHeight(page, HOUR_CELL)).toBeGreaterThan(before * 1.1)
  })

  test('pinching the month grows its rows instead of paging the month', async ({ page }) => {
    await page.goto('/month')
    await expect(page.locator(MONTH_CELL).first()).toBeVisible()
    const monthTitle = page.locator('[data-component="header"] h1')
    const titleBefore = await monthTitle.textContent()
    // The last cell belongs to a future week, which is not compressed; past
    // weeks deliberately keep their compact height.
    const cellCount = await page.locator(MONTH_CELL).count()
    const before = await boxHeight(page, MONTH_CELL, cellCount - 1)
    const point = await page.locator(MONTH_CELL).nth(cellCount - 1).evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })

    await webkitPinch(page, point, 1.5)

    await expect.poll(() => boxHeight(page, MONTH_CELL, cellCount - 1)).toBeGreaterThan(before * 1.1)
    // Zooming past the fit makes the grid scroll rather than reflow every row.
    const grid = page.locator(MONTH_GRID).first()
    await expect
      .poll(() => grid.evaluate((el) => el.scrollHeight > el.clientHeight))
      .toBe(true)
    await expect(monthTitle).toHaveText(titleBefore!)
  })

  test('pinching the adaptive month grows its rows instead of paging the month', async ({
    page,
  }) => {
    await setMonthEventLimit(page, 0)
    await page.goto('/month')
    await expect(page.locator(MONTH_CELL).first()).toBeVisible()
    const monthTitle = page.locator('[data-component="header"] h1')
    const titleBefore = await monthTitle.textContent()
    const cellCount = await page.locator(MONTH_CELL).count()
    const before = await boxHeight(page, MONTH_CELL, cellCount - 1)
    const point = await page.locator(MONTH_CELL).nth(cellCount - 1).evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })

    await webkitPinch(page, point, 1.5)

    await expect.poll(() => boxHeight(page, MONTH_CELL, cellCount - 1)).toBeGreaterThan(before * 1.1)
    const grid = page.locator(MONTH_GRID).first()
    await expect
      .poll(() => grid.evaluate((el) => el.scrollHeight > el.clientHeight))
      .toBe(true)
    await expect(monthTitle).toHaveText(titleBefore!)
  })
})
