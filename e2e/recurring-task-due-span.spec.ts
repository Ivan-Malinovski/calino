import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

/**
 * A recurring task is filed under its DUE day, but the rule generates
 * occurrence STARTS. When a task's DTSTART is more than a day before its DUE
 * (a task can span days in RFC 5545), the old fixed ±1-day scan never reached
 * the occurrence that belongs to a day: daily repeating tasks were missing
 * from the grid, today included.
 *
 * Seeded directly into the store like the other calendar specs — no CalDAV
 * server can rewrite the event mid-test.
 */
const NOW = new Date('2026-12-12T10:00:00')

const TASK = {
  id: 'span-daily',
  uid: 'span-daily',
  calendarId: 'default',
  title: 'Water the plants',
  type: 'task',
  // DTSTART two days before DUE: every day's occurrence starts two days
  // earlier than the day it is due.
  start: '2026-12-10T09:00:00',
  end: '2026-12-12T09:00:00',
  dueDate: '2026-12-12T09:00:00',
  isAllDay: false,
  completed: false,
  taskStatus: 'NEEDS-ACTION',
  rruleString: 'FREQ=DAILY',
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

test('a daily recurring task with a multi-day span lands on every due day', async ({ page }) => {
  await seed(page)
  await page.goto('/month')

  const cell = (date: string) => page.locator(`[data-date="${date}"]`)
  // Today's cell holds the occurrence whose DUE is today, even though that
  // occurrence started two days ago.
  await expect(cell('2026-12-12')).toContainText('Water the plants')
  // The series keeps one row per due day; the day before the first due date
  // has none, and tomorrow's occurrence is already there.
  await expect(cell('2026-12-11')).not.toContainText('Water the plants')
  await expect(cell('2026-12-13')).toContainText('Water the plants')
})
