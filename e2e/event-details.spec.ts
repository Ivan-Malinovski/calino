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
  await dialog.getByRole('button', { name: /link task or event/i }).click()
  await dialog.getByRole('searchbox').fill('Design 25')
  await dialog.getByRole('button', { name: 'Link Review design 25', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Unlink Review design 25' })).toBeVisible()
  const travel = dialog.getByRole('button', { name: /Travel time:/ })
  await travel.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(travel).toContainText('5 min')
  await expect(dialog.getByText('Attach files', { exact: true })).toBeVisible()
})
