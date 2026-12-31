import { expect, test } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

test.describe('dynamic favicon', () => {
  test('keeps the static icon markup before JavaScript runs', async ({ page }) => {
    const response = await page.request.get('/')
    expect(response.ok()).toBe(true)
    expect(await response.text()).toContain('href="/calino-icon.svg"')
  })

  test('the shared desktop and fallback icon has rounded corners at tray size', async ({ page }) => {
    await page.goto('/calino-icon.svg')
    const alpha = await page.evaluate(async () => {
      const icon = new Image()
      icon.src = location.href
      await icon.decode()
      const ctx = new OffscreenCanvas(32, 32).getContext('2d')!
      ctx.drawImage(icon, 0, 0, 32, 32)
      const opacity = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3]
      return {
        corners: [opacity(0, 0), opacity(31, 0), opacity(0, 31), opacity(31, 31)],
        edges: [opacity(16, 0), opacity(16, 31), opacity(0, 16), opacity(31, 16)],
      }
    })
    expect(alpha.corners).toEqual([0, 0, 0, 0])
    expect(alpha.edges).toEqual([255, 255, 255, 255])
  })

  test('replaces the tab icon with the browser local calendar day', async ({ page }) => {
    await clearState(page)
    await page.goto('/month')
    await expect(page.locator('[data-component="header"]')).toBeVisible()

    const day = await page.evaluate(() => new Date().getDate())
    const href = await page.locator('link[rel="icon"]').getAttribute('href')
    expect(href, 'expected the tab icon to be an SVG data URL').toMatch(/^data:image\/svg\+xml,/)
    const svg = decodeURIComponent(href!.slice('data:image/svg+xml,'.length))
    expect(svg).toContain(`>${day}</text>`)
  })
})
