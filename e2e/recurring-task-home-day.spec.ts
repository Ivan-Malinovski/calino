import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

/**
 * A daily task stored in Etc/UTC is due 05:00 UTC, which is 21:00 the previous
 * day in Los Angeles. Cloud task lists write the zone that way, and filing the
 * task by its UTC day moved today's occurrence into tomorrow's cell (and the
 * Tasks page said "Tomorrow" while the time shown was 9 pm today).
 *
 * The task is bucketed by the day the user sees it due on.
 */
test.use({ timezoneId: 'America/Los_Angeles' })

const NOW = new Date('2026-12-12T18:00:00-08:00')

const TASK = {
  id: 'utc-daily',
  uid: 'utc-daily',
  calendarId: 'default',
  title: 'BC',
  type: 'task',
  start: '2026-12-13T04:59:59',
  end: '2026-12-13T05:00:00',
  dueDate: '2026-12-13T05:00:00',
  isAllDay: false,
  timezone: 'Etc/UTC',
  completed: false,
  taskStatus: 'NEEDS-ACTION',
  rruleString: 'FREQ=DAILY;INTERVAL=1',
  recurrence: { frequency: 'daily', interval: 1 },
}

async function seed(page: Page): Promise<void> {
  await clearState(page)
  await page.clock.setFixedTime(NOW)
  await page.addInitScript(
    ({ event }: { event: unknown }) => {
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
            events: [event],
          },
          version: 1,
        })
      )
    },
    { event: TASK }
  )
}

test('a UTC daily task is due on the user’s own day', async ({ page }) => {
  await seed(page)
  await page.goto('/tasks')

  const row = page.locator('[data-component="task-row"]').filter({ hasText: 'BC' }).first()
  await expect(row).toContainText('Today', { timeout: 15_000 })

  await page.goto('/month')
  await expect(page.locator('[data-date="2026-12-12"]')).toContainText('BC')
  // 05:00 UTC on the 13th is 21:00 on the 12th in Los Angeles: not tomorrow.
  await expect(page.locator('[data-date="2026-12-13"]')).toContainText('BC')
  await expect(page.locator('[data-date="2026-12-11"]')).not.toContainText('BC')
})
