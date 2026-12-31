import { test, expect } from '@playwright/test'
import { clearState, STORAGE_KEYS } from './fixtures/localstorage'

test.describe('Sidebar sections', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
  })

  for (const weekNumbers of [true, false]) {
    test(`dates stay under their weekdays as the sidebar shrinks (week numbers: ${weekNumbers})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.addInitScript(
        ({ key, weekNumbers }) => {
          const settings = JSON.parse(localStorage.getItem(key)!)
          Object.assign(settings.state, {
            sidebarWidth: 500,
            showWeekNumbersInSidebar: weekNumbers,
          })
          localStorage.setItem(key, JSON.stringify(settings))
        },
        { key: STORAGE_KEYS.settings, weekNumbers }
      )
      await page.goto('/month')
      const sidebar = page.locator('[data-component="sidebar"]')
      const card = sidebar.locator('[data-component="sidebar-today-button"]').locator('..')
      const weekdays = card.locator('[data-component="mini-weekday"]')
      const dates = card.getByRole('button', { name: /^\d{1,2}$/ })
      const centers = (elements: Element[]) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect()
          return rect.x + rect.width / 2
        })
      await expect(weekdays).toHaveCount(7)
      await expect(card.locator('[data-component="mini-week-number"]').first()).toBeVisible({
        visible: weekNumbers,
      })
      await expect(sidebar).toHaveCSS('width', '500px')
      const bounds = (await sidebar.boundingBox())!
      await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + 40)
      await page.mouse.down()
      for (const width of [305, 255, 300]) {
        await page.mouse.move(bounds.x + width - 1, bounds.y + 40)
        await expect(sidebar).toHaveCSS('width', `${width}px`)
        const columns = await weekdays.evaluateAll(centers)
        const days = await dates.evaluateAll(centers)
        expect(days.length).toBeGreaterThanOrEqual(28)
        days.forEach((x, index) => expect(x).toBeCloseTo(columns[index % 7], 0))
      }
      await page.mouse.up()
    })
  }

  test('sidebar cards have room for their shadows when the sidebar scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 420 })
    await page.goto('/month')

    const miniCalendar = page.locator('[data-component="sidebar-today-button"]').locator('..')
    const tasks = page.locator('[data-component="tasks-section"]')

    for (const card of [miniCalendar, tasks]) {
      await expect(card).toBeVisible()
      const gutter = await card.evaluate((element) => {
        const scrollport = element.parentElement!
        const cardBounds = element.getBoundingClientRect()
        const scrollportLeft = scrollport.getBoundingClientRect().left + scrollport.clientLeft
        const scrollportRight = scrollportLeft + scrollport.clientWidth
        return Math.min(cardBounds.left - scrollportLeft, scrollportRight - cardBounds.right)
      })
      expect(gutter).toBeGreaterThanOrEqual(16)
    }

    const privacyLink = page
      .locator('[data-component="sidebar"]')
      .getByRole('link', { name: 'Privacy' })
    await privacyLink.scrollIntoViewIfNeeded()
    await expect(privacyLink).toBeInViewport()
  })

  test('calendar and category filters are revealed by their section buttons', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({
          state: {
            calendars: [
              {
                id: 'default',
                name: 'Offline calendar',
                color: '#4285F4',
                isVisible: true,
                isDefault: true,
                showTasksInViews: true,
              },
            ],
            categories: [
              {
                id: 'work',
                name: 'Work',
                color: '#EA4335',
              },
            ],
          },
          version: 1,
        })
      )
    })

    await page.goto('/month')

    const calendarSection = page.locator('[data-component="calendar-section-toggle"]')
    await expect(calendarSection).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('Offline calendar')).not.toBeVisible()

    await calendarSection.click()
    await expect(calendarSection).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Offline calendar')).toBeVisible()

    const categorySection = page.locator('[data-component="category-section-toggle"]')
    await expect(categorySection).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('button', { name: 'Work' })).not.toBeVisible()

    await categorySection.click()
    await expect(categorySection).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('button', { name: 'Work' })).toBeVisible()
  })

  test('calendar color picker applies a preset color', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({
          state: {
            calendars: [
              {
                id: 'default',
                name: 'Offline calendar',
                color: '#4285F4',
                isVisible: true,
                isDefault: true,
                showTasksInViews: true,
              },
            ],
          },
          version: 1,
        })
      )
    })

    await page.goto('/month')
    await page.locator('[data-component="calendar-section-toggle"]').click()

    const colorButton = page.getByRole('button', { name: 'Change Offline calendar color' })
    await colorButton.click()
    const picker = page.locator('[data-component="calendar-color-picker"]')
    await expect(picker).toBeVisible()
    const customColor = picker.getByLabel('Custom color for Offline calendar').locator('..')
    await expect(customColor).toBeVisible()
    const firstPreset = picker.getByRole('button', { name: 'Use #4285F4 for Offline calendar' })
    const [firstPresetBox, customColorBox] = await Promise.all([firstPreset.boundingBox(), customColor.boundingBox()])
    expect(firstPresetBox?.y).toBe(customColorBox?.y)

    await picker.getByRole('button', { name: 'Use #EA4335 for Offline calendar' }).click()
    await expect(picker).toBeHidden()
    await expect(colorButton).toHaveCSS('background-color', 'rgb(234, 67, 53)')
  })

  test('calendar color picker selects only the matching preset for lowercase colors', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({
          state: {
            calendars: [
              {
                id: 'default',
                name: 'Offline calendar',
                color: '#ea4335',
                isVisible: true,
                isDefault: true,
                showTasksInViews: true,
              },
            ],
          },
          version: 1,
        })
      )
    })

    await page.goto('/month')
    await page.locator('[data-component="calendar-section-toggle"]').click()
    await page.getByRole('button', { name: 'Change Offline calendar color' }).click()

    const preset = page.getByRole('button', { name: 'Use #EA4335 for Offline calendar' })
    const customColor = page.getByLabel('Custom color for Offline calendar').locator('..')
    await expect
      .poll(() => preset.evaluate((element) => getComputedStyle(element, '::after').content))
      .toBe('"✓"')
    await expect
      .poll(() => customColor.evaluate((element) => getComputedStyle(element, '::after').content))
      .toBe('none')
  })
})
