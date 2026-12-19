import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

async function seedTasks(page: Page, rolling = false): Promise<void> {
  await page.addInitScript((rolling) => {
    try {
      if (sessionStorage.getItem('__calino_cancellation')) return
      sessionStorage.setItem('__calino_cancellation', '1')
      const day = new Date().toISOString().slice(0, 7) + '-10'
      const events = [
        'Book restaurant',
        'Prepare presentation',
        'Submit invoice',
        'Water the plants',
      ].map((title, i) => ({
        id: `t${i}`,
        uid: `t${i}`,
        calendarId: 'default',
        title,
        type: 'task',
        start: `${day}T00:00:00`,
        end: `${day}T00:00:00`,
        dueDate: day,
        isAllDay: true,
        completed: i === 2,
        taskStatus: i === 2 ? 'COMPLETED' : i === 1 ? 'IN-PROCESS' : 'NEEDS-ACTION',
        rruleString: i === 3 ? 'FREQ=WEEKLY' : undefined,
        sortOrder: (i + 1) * 1000,
      }))
      const raw = localStorage.getItem('calino-storage')
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 1 }
      parsed.state = {
        ...(parsed.state ?? {}),
        events,
        calendars: [
          {
            id: 'default',
            name: 'Personal',
            color: '#4285F4',
            isVisible: true,
            isDefault: true,
            taskCompletionMode: rolling ? 'rolling' : 'override',
            showTasksInViews: true,
          },
        ],
      }
      localStorage.setItem('calino-storage', JSON.stringify(parsed))
    } catch {
      /* noop */
    }
  }, rolling)
}

test('cancel and reopen a task, one occurrence and a series', async ({ page }) => {
  await clearState(page)
  await seedTasks(page)
  await page.goto('/tasks')
  const row = (id: string) => page.locator(`[data-task-id="${id}"]`)
  const action = (name: string) => page.getByRole('button', { name, exact: true })
  await action('All').click()
  await row('t0').click({ button: 'right' })
  await action('Cancel task').click()
  await expect(row('t0')).toContainText('Cancelled')
  await page.reload()
  await action('All').click()
  await expect(row('t0')).toContainText('Cancelled')
  await action('Active').click()
  await expect(row('t0')).toHaveCount(0)
  await action('Closed').click()
  await expect(row('t0')).toBeVisible()
  await row('t0').getByRole('button', { name: 'Reopen task' }).click()
  await action('All').click()
  await expect(row('t0')).not.toContainText('Cancelled')
  await row('t3').click({ button: 'right' })
  await action('Cancel this occurrence').click()
  await expect(action('Cancel this occurrence')).toHaveCount(0)
  await expect(page.locator('[data-task-id^="t3"]')).toHaveCount(2)
  await row('t3').click({ button: 'right' })
  await action('Cancel entire series').click()
  await expect(row('t3')).toContainText('Cancelled')
  await row('t3').getByRole('button', { name: 'Reopen task' }).click()
  await expect(page.locator('[data-task-id^="t3"]')).toHaveCount(2)
  await page.locator('[data-task-id^="t3-"]').getByRole('button', { name: 'Reopen task' }).click()
  await expect(page.locator('[data-task-id^="t3"]')).toHaveCount(1)
  await row('t0').locator('[data-component="task-title"]').click()
  const status = page.locator('[data-component="task-status"]')
  await status.selectOption('CANCELLED')
  await page.locator('[data-component="task-status"]').blur()
  await action('Save').click()
  await expect(row('t0')).toContainText('Cancelled')
})

test('mobile task editor can cancel and reopen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await clearState(page)
  await seedTasks(page)
  await page.goto('/tasks')
  const row = page.locator('[data-task-id="t0"]')
  await row.locator('[data-component="task-title"]').click()
  await page.locator('[data-component="task-status"]').selectOption('CANCELLED')
  await page.locator('[data-component="task-status"]').blur()
  await page.locator('[data-component="modal-save"]').click()
  await page.getByRole('button', { name: /^Closed/ }).click()
  await expect(row).toContainText('Cancelled')
  await row.getByRole('button', { name: 'Reopen task' }).click()
  await page.getByRole('button', { name: /^Active/ }).click()
  await expect(row).toBeVisible()
})

test('hidden on the calendar until the setting is disabled', async ({ page }) => {
  await clearState(page)
  await seedTasks(page)
  await page.goto('/tasks')
  await page.locator('[data-task-id="t0"]').click({ button: 'right' })
  await page.getByRole('button', { name: 'Cancel task', exact: true }).click()
  await page.getByRole('button', { name: 'Closed', exact: true }).click()
  await expect(page.locator('[data-task-id="t0"]')).toContainText('Cancelled')
  const month = '/month'
  await page.goto(month)
  const calendar = page.locator('main')
  await expect(calendar.getByText('Prepare presentation').first()).toBeVisible()
  await expect(calendar.getByText('Book restaurant')).toHaveCount(0)
  await page.goto('/settings?tab=tasks')
  const toggle = page.locator('[data-component="toggle"][data-setting="hide-completed-tasks"]')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await page.goto(month)
  await expect(calendar.getByText('Book restaurant').first()).toBeVisible()
})

test('rolling calendars offer only whole-series cancellation', async ({ page }) => {
  await clearState(page)
  await seedTasks(page, true)
  await page.goto('/tasks')
  await page.locator('[data-task-id="t3"]').click({ button: 'right' })
  await expect(page.getByRole('button', { name: 'Cancel entire series' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel this occurrence' })).toHaveCount(0)
})

test('an earlier cancelled occurrence reopens even after completing a later one', async ({
  page,
}) => {
  await clearState(page)
  await seedTasks(page)
  await page.goto('/tasks')
  const row = page.locator('[data-task-id="t3"]')
  const action = (name: string) => page.getByRole('button', { name, exact: true })
  await row.click({ button: 'right' })
  await action('Cancel this occurrence').click()
  await expect(action('Cancel this occurrence')).toHaveCount(0)
  await row.click({ button: 'right' })
  await expect(page.locator('[data-component="task-completion-burst"]')).toHaveCount(0)
  await action('Mark as done').click()
  await expect(page.locator('[data-component="task-completion-burst"] svg')).toBeVisible()
  await action('Closed').click()
  const cancelled = page.locator('[data-task-id^="t3-"]').filter({ hasText: 'Cancelled' })
  const id = await cancelled.getAttribute('data-task-id')
  await cancelled.getByRole('button', { name: 'Reopen task' }).click()
  await page.reload()
  await action('Active').click()
  await expect(page.locator(`[data-task-id="${id}"]`)).toBeVisible()
  await expect(row).toBeVisible()
})
