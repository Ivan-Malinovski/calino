import { expect, test, type Page } from '@playwright/test'
import { clearState, seedCalendarCapabilities } from './fixtures/localstorage'

async function configureDefault(page: Page, calendarId: string): Promise<void> {
  await clearState(page)
  await seedCalendarCapabilities(page, [
    { id: 'default', name: 'Offline Calendar', components: ['VEVENT', 'VTODO'] },
    { id: 'work', name: 'Work', components: ['VEVENT', 'VTODO'] },
    { id: 'events-only', name: 'Events only', components: ['VEVENT'] },
  ])
  await page.goto('/settings?tab=calendar')
  const defaultCalendar = page.getByRole('combobox', { name: 'Default calendar', exact: true })
  await defaultCalendar.selectOption(calendarId)
  await expect(defaultCalendar).toHaveValue(calendarId)
}

for (const [defaultId, taskCalendarId] of [
  ['work', 'work'],
  ['events-only', 'default'],
]) {
  test(`Tasks composer with ${defaultId} as the configured default`, async ({ page }) => {
    await configureDefault(page, defaultId)
    await page.goto('/tasks')
    await page.locator('[data-component="add-task-button"]').click()
    const composer = page.getByPlaceholder('What needs doing?')
    await composer.fill('Draft agenda')
    await composer.press('Enter')
    const calendar = page.locator('[data-component="event-calendar-select"]')
    await expect(calendar).toHaveValue(taskCalendarId)
    await expect(calendar.locator('option[value="events-only"]')).toHaveCount(0)
    await page.locator('[data-component="modal-save"]').click()
    const task = page.locator('[data-component="task-row"]').getByText('Draft agenda')
    await task.click()
    await expect(calendar).toHaveValue(taskCalendarId)
  })

  test(`Search quick-add task with ${defaultId} as the configured default`, async ({ page }) => {
    await configureDefault(page, defaultId)
    await page.goto('/month')
    await page.getByRole('button', { name: 'Search or commands' }).click()
    const palette = page.locator('[data-component="command-palette"]')
    await palette.locator('input').first().fill('todo buy milk')
    await palette.getByText('Task: Buy milk').click()
    await expect(palette).toBeHidden()
    await page.goto('/tasks')
    await page.locator('[data-component="task-project-filter"]').click()
    const projectMenu = page.locator('[data-component="task-project-menu"]')
    await projectMenu
      .getByRole('menuitem', { name: taskCalendarId === 'work' ? 'Work' : 'Offline Calendar' })
      .click()
    await expect(page.locator('[data-component="task-row"]').getByText('Buy milk')).toBeVisible()
  })
}
