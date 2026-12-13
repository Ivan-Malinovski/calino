import { test, expect, type Page } from '@playwright/test'
import ICAL from 'ical.js'
import { clearState, seedAccount } from './fixtures/localstorage'

// Saving a task must not change the frame it is stored in: floating stays
// floating and a zoned task keeps its TZID. Inspect the stored resource.
test.use({ timezoneId: 'America/Los_Angeles' })
// The tests share one collection and each resets it, so they take turns.
test.describe.configure({ mode: 'default' })

async function seed(
  page: Page,
  baseURL: string,
  name: string,
  home = 'America/Los_Angeles'
): Promise<string> {
  await page.request.post(
    `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent('/dav/calendars/user/task-frames/')}`
  )
  await clearState(page)
  const accountId = await seedAccount(page, {
    id: `floating-${name}`,
    name: 'Mock CalDAV',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [{ name: 'Task Frames', path: 'calendars/user/task-frames/', isDefault: true }],
  })
  await page.addInitScript((home) => {
    if (sessionStorage.getItem('floating-settings')) return
    sessionStorage.setItem('floating-settings', '1')
    const settings = JSON.parse(localStorage.getItem('calino-settings')!)
    Object.assign(settings.state, {
      homeTimezone: home,
      dateFormat: 'yyyy-MM-dd',
      timeFormat: '24h',
    })
    localStorage.setItem('calino-settings', JSON.stringify(settings))
  }, home)
  return accountId
}

async function fetchTodo(page: Page, responseUrl: string): Promise<ICAL.Component> {
  const saved = await page.request.get(responseUrl)
  expect(saved.ok()).toBeTruthy()
  return new ICAL.Component(ICAL.parse(await saved.text())).getFirstSubcomponent('vtodo')!
}

test('editing a task from another zone keeps its zone and its instant', async ({
  page,
  baseURL,
}) => {
  await seed(page, baseURL!, 'edit')
  // A 9 PM Los Angeles task stored as 05:00 the next day in Etc/UTC.
  const put = await page.request.put(
    `${baseURL}/mock-caldav/dav/calendars/user/task-frames/bc.ics`,
    {
      data: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Other Client//EN',
        'BEGIN:VTODO',
        'UID:bc',
        'SUMMARY:BC',
        'DTSTART;TZID=Etc/UTC:20261213T045959',
        'DUE;TZID=Etc/UTC:20261213T050000',
        'RRULE:FREQ=DAILY',
        'END:VTODO',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    }
  )
  expect(put.ok()).toBeTruthy()

  await page.goto('/tasks')
  const row = page.locator('[data-component="task-row"]').filter({ hasText: 'BC' }).first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.click()

  const modal = page.locator('[data-component="modal-card"]')
  // The form shows the home day and time.
  await expect(modal.locator('#due-date')).toHaveValue('2026-12-12')
  await expect(modal.locator('#due-time')).toHaveValue('21:00')
  await modal.locator('[data-component="event-title-input"]').fill('BC 2')

  const written = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes('/task-frames/') && r.ok()
  )
  await modal.locator('[data-component="modal-save"]').click()
  // Editing a series asks for a scope; the master only changes with "All tasks".
  await page.getByRole('button', { name: 'All tasks' }).click()
  const todo = await fetchTodo(page, (await written).url())
  const due = todo.getFirstProperty('due')!

  // Written back in the task's own zone: not moved to 21:00 UTC.
  expect(due.toICALString()).toBe('DUE;TZID=Etc/UTC:20261213T050000')
})

test('editing a floating task leaves it floating', async ({ page, baseURL }) => {
  await seed(page, baseURL!, 'floating')
  const put = await page.request.put(
    `${baseURL}/mock-caldav/dav/calendars/user/task-frames/fl.ics`,
    {
      data: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Other Client//EN',
        'BEGIN:VTODO',
        'UID:fl',
        'SUMMARY:Floating',
        'DUE:20261212T210000',
        'END:VTODO',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    }
  )
  expect(put.ok()).toBeTruthy()

  await page.goto('/tasks')
  const row = page.locator('[data-component="task-row"]').filter({ hasText: 'Floating' }).first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.click()
  const modal = page.locator('[data-component="modal-card"]')
  await modal.locator('[data-component="event-title-input"]').fill('Floating edited')
  const written = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes('/task-frames/') && r.ok()
  )
  await modal.locator('[data-component="modal-save"]').click()
  const due = (await fetchTodo(page, (await written).url())).getFirstProperty('due')!

  expect(due.toICALString()).toBe('DUE:20261212T210000')
})

test.describe('single occurrence of a zoned series', () => {
  test.use({ timezoneId: 'Europe/Copenhagen' })

  test('keeps the master TZID on DTSTART, DUE and RECURRENCE-ID', async ({ page, baseURL }) => {
    await seed(page, baseURL!, 'zoned', 'Europe/Copenhagen')
    const put = await page.request.put(
      `${baseURL}/mock-caldav/dav/calendars/user/task-frames/zoned.ics`,
      {
        data: [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//Other Client//EN',
          'BEGIN:VTODO',
          'UID:zoned',
          'SUMMARY:Zoned',
          'DTSTART;TZID=Europe/Copenhagen:20261213T210000',
          'DUE;TZID=Europe/Copenhagen:20261213T210000',
          'RRULE:FREQ=DAILY',
          'END:VTODO',
          'END:VCALENDAR',
          '',
        ].join('\r\n'),
      }
    )
    expect(put.ok()).toBeTruthy()

    await page.goto('/tasks')
    const row = page.locator('[data-component="task-row"]').filter({ hasText: 'Zoned' }).first()
    await expect(row).toBeVisible({ timeout: 15_000 })
    await row.click()

    const modal = page.locator('[data-component="modal-card"]')
    await modal.locator('[data-component="event-title-input"]').fill('Zoned edited')
    const written = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().includes('/task-frames/') && r.ok()
    )
    await modal.locator('[data-component="modal-save"]').click()
    await page.getByRole('button', { name: 'This task only' }).click()

    const saved = await page.request.get((await written).url())
    const comp = new ICAL.Component(ICAL.parse(await saved.text()))
    const exception = comp.getAllSubcomponents('vtodo').find((t) => t.hasProperty('recurrence-id'))
    expect(exception).toBeDefined()
    expect(exception!.getFirstProperty('dtstart')!.toICALString()).toBe(
      'DTSTART;TZID=Europe/Copenhagen:20261213T210000'
    )
    expect(exception!.getFirstProperty('due')!.toICALString()).toBe(
      'DUE;TZID=Europe/Copenhagen:20261213T210000'
    )
    expect(exception!.getFirstProperty('recurrence-id')!.toICALString()).toBe(
      'RECURRENCE-ID;TZID=Europe/Copenhagen:20261213T210000'
    )
  })
})
