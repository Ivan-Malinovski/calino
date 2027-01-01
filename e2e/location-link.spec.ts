import { test, expect } from '@playwright/test'
import { clearState, STORAGE_KEYS } from './fixtures/localstorage'

const locations = [
  {
    title: 'Meeting URL',
    location: 'https://example.com/meeting?room=1#join',
    href: 'https://example.com/meeting?room=1#join',
  },
  {
    title: 'Local HTTP URL',
    location: 'http://example.com/meeting',
    href: 'http://example.com/meeting',
  },
  { title: 'Physical room', location: 'Meeting room 5' },
  { title: 'Mixed location', location: 'Room 5 https://example.com/meeting' },
  { title: 'Dangerous scheme', location: 'javascript:alert(1)' },
  { title: 'Malformed URL', location: 'https:///example.com' },
  { title: 'Embedded whitespace', location: 'https://example.com/meeting room' },
]

for (const item of locations) {
  test(`event location: ${item.title}`, async ({ page, context }) => {
    await clearState(page)
    const start = new Date()
    start.setHours(10, 0, 0, 0)
    const end = new Date(start)
    end.setHours(12)
    await page.addInitScript(
      ({ key, event }) => {
        if (sessionStorage.getItem('location-link-seeded')) return
        sessionStorage.setItem('location-link-seeded', '1')
        const parsed = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":2}')
        parsed.state.events = [event]
        localStorage.setItem(key, JSON.stringify(parsed))
      },
      {
        key: STORAGE_KEYS.calendar,
        event: {
          id: 'location-link-test',
          title: item.title,
          location: item.location,
          start: start.toISOString(),
          end: end.toISOString(),
          isAllDay: false,
          calendarId: 'default',
          type: 'event',
        },
      }
    )
    await context.route('https://example.com/**', (route) =>
      route.fulfill({ body: 'Synthetic meeting' })
    )
    await context.route('http://example.com/**', (route) =>
      route.fulfill({ body: 'Synthetic meeting' })
    )
    await context.route('https://www.google.com/maps/**', (route) =>
      route.fulfill({ body: 'Synthetic maps' })
    )
    await page.goto('/week')
    const card = page.locator('[data-component="event-card"]', { hasText: item.title }).first()
    const expected =
      item.href ??
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.location)}`
    await expect(card.getByRole('link')).toHaveAttribute('href', expected)
    await card.click()
    const preview = page.locator('[data-component="event-preview"]')
    const link = preview.getByRole('link', { name: /open .*?(?:in maps|link)/i })
    await expect(link).toHaveAttribute('href', expected)
    await expect(link).toHaveAccessibleName(item.href ? /open link/i : /open .* in maps/i)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    const popupPromise = context.waitForEvent('page')
    await link.click()
    const popup = await popupPromise
    await expect(popup).toHaveURL(expected)
    await expect(popup.locator('body')).toHaveText(
      item.href ? 'Synthetic meeting' : 'Synthetic maps'
    )
    expect(await popup.evaluate(() => window.opener)).toBeNull()
    await expect(preview).toBeVisible()
    await popup.close()
  })
}
