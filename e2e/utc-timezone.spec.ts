import { test, expect } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

// A browser whose timezone is UTC (privacy settings, containers, servers) could
// not save a new event: ical.js threw while adding a VTIMEZONE for "UTC", and
// the change stayed queued without ever reaching the server.
test.use({ timezoneId: 'UTC' })

const CALENDAR_PATH = '/dav/calendars/user/utc-zone/'

test('a new event reaches the server from a browser set to UTC', async ({ page, baseURL }) => {
  const prefix = encodeURIComponent(CALENDAR_PATH)
  await page.request.post(`${baseURL!}/mock-caldav/__test__/reset?prefix=${prefix}`)
  await clearState(page)
  await seedAccount(page, {
    id: 'utc-zone-account',
    name: 'Mock Radicale',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
  })

  await page.goto('/month')
  await page.locator('[data-component="sync-all-calendars"]').click()

  const dayCell = page.locator('[data-date]').first()
  await expect(dayCell).toBeVisible({ timeout: 10_000 })
  await dayCell.click()
  const modal = page.locator('[data-component="modal-card"]')
  await modal.locator('[data-component="event-title-input"]').fill('Made in UTC')
  await modal.locator('[data-component="event-calendar-select"]').selectOption({ label: 'UTC Zone' })
  await modal.locator('[data-component="modal-save"]').click()

  const stored = async (): Promise<string> => {
    const res = await page.request.get(`${baseURL!}/mock-caldav/__test__/dump?prefix=${prefix}`)
    return Object.values((await res.json()) as Record<string, string>).join('')
  }
  await expect.poll(stored).toContain('SUMMARY:Made in UTC')

  // UTC times are written with a Z and no TZID (RFC 5545 §3.3.5).
  const ics = await stored()
  expect(ics).toMatch(/DTSTART:\d{8}T\d{6}Z/)
  expect(ics).not.toContain('TZID')
})
