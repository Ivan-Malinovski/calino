import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

function todayLocal(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

interface EventSeed {
  id: string
  title: string
  start: string
  end: string
  type?: string
  reminders?: { id: string; minutesBefore: number; method: string }[]
  attendees?: { email: string }[]
}

async function seedEvents(page: Page, events: EventSeed[]): Promise<void> {
  await page.addInitScript(
    ({ calendarKey, events }: { calendarKey: string; events: EventSeed[] }) => {
      try {
        if (sessionStorage.getItem('__calino_test_attendees')) return
        sessionStorage.setItem('__calino_test_attendees', '1')
        const raw = localStorage.getItem(calendarKey)
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 2 }
        parsed.state = {
          ...(parsed.state ?? {}),
          events: [
            ...(parsed.state?.events ?? []),
            ...events.map((e) => ({
              ...e,
              type: e.type ?? 'event',
              isAllDay: false,
              calendarId: 'default',
            })),
          ],
        }
        localStorage.setItem(calendarKey, JSON.stringify(parsed))
      } catch {
        /* noop */
      }
    },
    { calendarKey: 'calino-storage', events }
  )
}

test('searches related items without rendering every candidate in the event form', async ({
  page,
}) => {
  await clearState(page)
  const day = todayLocal()
  await seedEvents(page, [
    {
      id: 'review',
      title: 'Team meeting',
      start: `${day}T14:00:00`,
      end: `${day}T15:00:00`,
      reminders: [{ id: 'alert', minutesBefore: 15, method: 'popup' }],
    },
    ...Array.from({ length: 36 }, (_, i) => ({
      id: `task-${i}`,
      title: `Review design ${i + 1}`,
      type: 'task',
      start: `${day}T09:00:00`,
      end: `${day}T09:10:00`,
    })),
  ])
  await page.goto('/week')
  await page.locator('[data-component="event-card"]', { hasText: 'Team meeting' }).first().click()
  await page
    .locator('[data-component="event-preview"]')
    .getByRole('button', { name: /open event/i })
    .click()
  const dialog = page.getByRole('dialog').last()
  const toggle = dialog.locator('[data-component="event-advanced-toggle"]')
  await toggle.click()
  await toggle.scrollIntoViewIfNeeded()
  await expect(dialog.getByRole('button', { name: 'Review design 1', exact: true })).toHaveCount(0)
  const link = dialog.getByRole('button', { name: /link task or event/i })
  const attach = dialog.getByText('Attach files', { exact: true })
  function textTop(node: HTMLElement | SVGElement) {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().top
  }
  const [linkTop, attachTop] = await Promise.all([link.evaluate(textTop), attach.evaluate(textTop)])
  expect(Math.abs(linkTop - attachTop)).toBeLessThanOrEqual(1)
  await link.click()
  await dialog.getByRole('searchbox').fill('Design 25')
  await dialog.getByRole('button', { name: 'Link Review design 25', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Unlink Review design 25' })).toBeVisible()
  const travel = dialog.getByRole('button', { name: /Travel time:/ })
  await travel.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(travel).toContainText('5 min')
  await expect(attach).toBeVisible()
})

test('keeps the event controls compact with 46 guests in dark mode', async ({ page }) => {
  await clearState(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  const day = todayLocal()
  await seedEvents(page, [
    {
      id: 'large-meeting',
      title: 'Large meeting',
      start: `${day}T14:00:00`,
      end: `${day}T15:00:00`,
      attendees: Array.from({ length: 46 }, (_, i) => ({ email: `guest${i}@example.com` })),
    },
  ])
  await page.goto('/week')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('[data-component="event-card"]', { hasText: 'Large meeting' }).first().click()
  await page
    .locator('[data-component="event-preview"]')
    .getByRole('button', { name: /open event/i })
    .click()
  const dialog = page.getByRole('dialog').last()
  const toggle = dialog.locator('[data-component="event-advanced-toggle"]')
  await expect(toggle).toHaveText('Details')
  await expect(toggle).toHaveAccessibleName('Details')
  await expect(toggle).toHaveAccessibleDescription('')
  await toggle.click()
  await expect(toggle).toHaveText('Details')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle).toHaveAccessibleDescription('')
  const section = dialog.locator('[data-component="event-advanced-options"] > div')
  await expect(section).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  const allDay = dialog.getByText('All day', { exact: true })
  const row = await allDay.boundingBox()
  const button = await toggle.boundingBox()
  expect(Math.abs(row!.y + row!.height / 2 - (button!.y + button!.height / 2))).toBeLessThan(2)
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 })
    expect(
      await allDay.evaluate((node) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return range.getClientRects().length
      })
    ).toBe(1)
  }
})
