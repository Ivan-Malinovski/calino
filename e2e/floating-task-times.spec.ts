import { test, expect, type Page } from '@playwright/test'
import ICAL from 'ical.js'
import { clearState, seedAccount } from './fixtures/localstorage'

// A task due time is a wall clock, like Google Tasks: 21:00 means 21:00 in
// every client (Nextcloud, Tasks.org, Fossify), not an instant that another
// zone reads as 5:00 AM. Inspect the resource the server actually stored.
test.describe('floating task times', () => {
  test.describe.configure({ mode: 'serial' })
  test.use({ timezoneId: 'America/Los_Angeles' })

  test.beforeEach(async ({ page, baseURL }) => {
    await page.request.post(
      `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent('/dav/calendars/user/personal/')}`
    )
    await clearState(page)
    await seedAccount(page, {
      id: 'floating-account',
      name: 'Mock CalDAV',
      serverUrl: `${baseURL}/mock-caldav/dav/`,
      username: 'user',
      password: 'pass',
    })
    await page.addInitScript(() => {
      if (sessionStorage.getItem('floating-settings')) return
      sessionStorage.setItem('floating-settings', '1')
      const settings = JSON.parse(localStorage.getItem('calino-settings')!)
      Object.assign(settings.state, {
        homeTimezone: 'America/Los_Angeles',
        dateFormat: 'yyyy-MM-dd',
        timeFormat: '24h',
      })
      localStorage.setItem('calino-settings', JSON.stringify(settings))
    })
  })

  async function createTask(page: Page, title: string, time: string): Promise<ICAL.Component> {
    await page.goto('/tasks')
    await page.locator('[data-component="sync-all-calendars"]').click()
    await page.locator('[data-component="add-task-button"]').click()
    const composer = page.getByPlaceholder('What needs doing?')
    await composer.fill(title)
    await composer.press('Enter')
    const modal = page.locator('[data-component="modal-card"]')
    await modal.locator('[data-component="event-calendar-select"]').selectOption({ label: 'Personal' })
    await modal.locator('[data-component="due-mode-datetime"]').click()
    await modal.locator('#due-date').fill('2027-03-27')
    await modal.locator('#due-date').press('Tab')
    await modal.locator('#due-time').fill(time)
    await modal.locator('#due-time').press('Tab')

    const written = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().includes('/personal/') && r.ok()
    )
    await page.locator('[data-component="modal-save"]').click()
    const response = await written
    const saved = await page.request.get(response.url())
    expect(saved.ok()).toBeTruthy()
    return new ICAL.Component(ICAL.parse(await saved.text())).getFirstSubcomponent('vtodo')!
  }

  test('stores a 21:00 task as 21:00 with no zone or UTC marker', async ({ page }) => {
    const todo = await createTask(page, 'Floating task', '21:00')
    const due = todo.getFirstProperty('due')!

    expect(due.toICALString()).toBe('DUE:20270327T210000')
    expect(due.getParameter('tzid')).toBeUndefined()
    expect(due.getFirstValue().zone.tzid).toBe('floating')
    // Nothing else stamped a zone onto the task.
    expect(todo.toString()).not.toMatch(/TZID=/)
    expect(todo.toString()).not.toMatch(/DUE:20270327T210000Z/)
  })
})
