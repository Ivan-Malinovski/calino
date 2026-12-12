import { expect, test } from '@playwright/test'

test.describe('desktop notification assets', () => {
  test('serves the icon used by browser reminders', async ({ page }) => {
    const response = await page.goto('/apple-touch-icon.png')

    expect(response?.ok()).toBe(true)
    expect(response?.headers()['content-type']).toContain('image/png')
  })
})

test('a reminder for tomorrow says tomorrow in the notification', async ({ page }) => {
  const { clearState, STORAGE_KEYS } = await import('./fixtures/localstorage')
  await clearState(page)
  const now = new Date('2026-09-23T12:00:00')
  await page.clock.install({ time: now })
  await page.addInitScript(({ calendarKey }) => {
    const eventStart = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const eventEnd = new Date(eventStart.getTime() + 60 * 60 * 1000)
    const event = {
      id: 'tomorrow-reminder', calendarId: 'default', title: 'Tomorrow appointment',
      start: eventStart.toISOString(), end: eventEnd.toISOString(), isAllDay: false,
      type: 'event', reminders: [{ id: 'day-before', minutesBefore: 1440, method: 'popup' }],
    }
    const raw = localStorage.getItem(calendarKey)
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 2 }
    parsed.state = { ...parsed.state, events: [...(parsed.state?.events ?? []), event] }
    localStorage.setItem(calendarKey, JSON.stringify(parsed))
    ;(window as unknown as { reminderBodies: string[] }).reminderBodies = []
    class MockNotification {
      static permission = 'granted'
      onclick: (() => void) | null = null
      constructor(_title: string, options: { body: string }) {
        ;(window as unknown as { reminderBodies: string[] }).reminderBodies.push(options.body)
      }
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: MockNotification, configurable: true })
  }, { calendarKey: STORAGE_KEYS.calendar })
  await page.goto('/')
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { reminderBodies: string[] }).reminderBodies
  )).toContainEqual(expect.stringContaining('tomorrow'))
})


test('does not replay a shown browser reminder after reload while catching up a missed one', async ({ page }) => {
  const { clearState, STORAGE_KEYS } = await import('./fixtures/localstorage')
  await clearState(page)
  const now = Date.now()
  await page.addInitScript(({ key, now }) => {
    const reopened = sessionStorage.getItem('reminder-reload') === '1'
    sessionStorage.setItem('reminder-reload', '1')
    const raw = localStorage.getItem(key)
    const data = raw ? JSON.parse(raw) : { state: {}, version: 2 }
    // Both triggers are ten minutes in the past: only catch-up can deliver them.
    const events = (reopened ? ['Already shown', 'Missed reminder'] : ['Already shown']).map(title => ({
      id: title, calendarId: 'default', title, type: 'event', isAllDay: false,
      start: new Date(now + 5 * 60_000).toISOString(), end: new Date(now + 65 * 60_000).toISOString(),
      reminders: [{ id: 'quarter-hour', minutesBefore: 15, method: 'popup' }],
    }))
    localStorage.setItem(key, JSON.stringify({ ...data, state: { ...data.state, events } }))
    const shown: string[] = []
    Object.assign(window, { shownTitles: shown })
    class MockNotification {
      static permission = 'granted'
      constructor(title: string) { shown.push(title) }
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: MockNotification, configurable: true })
  }, { key: STORAGE_KEYS.calendar, now })
  const titles = () => page.evaluate(() => (window as unknown as { shownTitles: string[] }).shownTitles)
  await page.goto('/')
  await expect.poll(titles).toEqual(['Already shown'])
  await page.reload()
  await expect.poll(titles).toEqual(['Missed reminder'])
})
