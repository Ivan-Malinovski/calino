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

/** Seed one reminder event and report its toast. `startOffsetMs` is from load time. */
async function seedReminder(
  page: import('@playwright/test').Page,
  now: Date,
  event: { id: string; title: string; startOffsetMs: number; minutesBefore: number }
): Promise<void> {
  const { clearState, STORAGE_KEYS } = await import('./fixtures/localstorage')
  await clearState(page)
  await page.clock.install({ time: now })
  await page.addInitScript(
    ({ key, event }) => {
      if (!sessionStorage.getItem('__calino_test_reminder_seeded')) {
        sessionStorage.setItem('__calino_test_reminder_seeded', '1')
        const start = new Date(Date.now() + event.startOffsetMs)
        const seeded = {
          id: event.id,
          calendarId: 'default',
          title: event.title,
          start: start.toISOString(),
          end: new Date(start.getTime() + 60 * 60 * 1000).toISOString(),
          isAllDay: false,
          type: 'event',
          reminders: [{ id: 'server-a', minutesBefore: event.minutesBefore, method: 'popup' }],
        }
        const raw = localStorage.getItem(key)
        const data = raw ? JSON.parse(raw) : { state: {}, version: 2 }
        localStorage.setItem(
          key,
          JSON.stringify({ ...data, state: { ...data.state, events: [...(data.state?.events ?? []), seeded] } })
        )
      }
      class MockNotification {
        static permission = 'granted'
        constructor(title: string) {
          const shown = JSON.parse(sessionStorage.getItem('notifications') ?? '[]')
          sessionStorage.setItem('notifications', JSON.stringify([...shown, title]))
        }
        close() {}
      }
      Object.defineProperty(window, 'Notification', { value: MockNotification, configurable: true })
    },
    { key: STORAGE_KEYS.calendar, event }
  )
}

for (const route of ['calendar', 'settings', 'direct settings']) {
  test(`desktop tray shows a reminder exactly once from ${route}`, async ({ page }) => {
    await seedReminder(page, new Date('2026-09-23T12:00:00'), {
      id: 'tray',
      title: 'Tray reminder',
      startOffsetMs: 18 * 60_000,
      minutesBefore: 15,
    })
    await page.addInitScript(() => {
      Object.assign(window, { __TAURI__: { core: { invoke: async () => undefined } } })
    })
    await page.goto(route === 'direct settings' ? '/settings' : '/month')
    if (route === 'settings') {
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
    }
    if (route === 'calendar') {
      await page.locator('.app').waitFor()
    } else {
      await expect(page.locator('[data-component="settings-page"]')).toBeVisible()
    }
    const notifications = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('notifications') ?? '[]'))
    expect(await notifications()).toEqual([])
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(4 * 60_000)
    await expect.poll(notifications).toEqual(['Tray reminder'])
    await page.clock.runFor(60_000)
    expect(await notifications()).toEqual(['Tray reminder'])
  })
}

test('a CalDAV re-parse that assigns a new reminder id does not re-announce it', async ({ page }) => {
  const { STORAGE_KEYS } = await import('./fixtures/localstorage')
  const now = new Date('2026-09-23T12:00:00')
  // Catch-up trigger: the alarm fired 2h15m ago.
  await seedReminder(page, now, {
    id: 'reparsed-reminder',
    title: 'Reparsed appointment',
    startOffsetMs: -2 * 60 * 60 * 1000,
    minutesBefore: 15,
  })

  await page.goto('/')
  const toast = page.locator('[data-sonner-toast]', { hasText: 'Reparsed appointment' })
  await expect(toast).toBeVisible()

  // Simulate the parser: a VALARM carries no id, so a re-parse hands the same
  // alarm a brand-new Reminder.id. A control reminder, never shown before, is
  // added too: its toast proves the post-reload check ran, so the missing
  // repeat below can't just be a check that hasn't happened yet.
  await page.evaluate(async (key) => {
    const raw = JSON.parse((await window.readStored(key)) ?? '{}')
    const event = raw.state.events.find((e: { id: string }) => e.id === 'reparsed-reminder')
    event.reminders[0].id = `server-${Date.now()}`
    const start = new Date(Date.now() - 2 * 60 * 60 * 1000)
    raw.state.events.push({
      ...event,
      id: 'control-reminder',
      title: 'Control appointment',
      start: start.toISOString(),
      end: new Date(start.getTime() + 60 * 60 * 1000).toISOString(),
    })
    localStorage.setItem(key, JSON.stringify(raw))
  }, STORAGE_KEYS.calendar)

  await page.reload()

  await expect(page.locator('[data-sonner-toast]', { hasText: 'Control appointment' })).toBeVisible()
  await expect(page.locator('[data-sonner-toast]', { hasText: 'Reparsed appointment' })).toHaveCount(0)
})

test('a reminder toast can be dismissed with its close button', async ({ page }) => {
  const now = new Date('2026-09-23T12:00:00')
  // Starts in 15 minutes with a 15-minute reminder: fires in the live window.
  await seedReminder(page, now, {
    id: 'live-reminder',
    title: 'Live appointment',
    startOffsetMs: 15 * 60 * 1000,
    minutesBefore: 15,
  })

  await page.goto('/')
  const toast = page.locator('[data-sonner-toast]', { hasText: 'Live appointment' })
  await expect(toast).toBeVisible()

  await toast.getByRole('button', { name: 'Close', exact: true }).click()

  await expect(toast).toHaveCount(0)
})

test('disabling reminders clears pending native notifications', async ({page}) => {
  const {clearState} = await import('./fixtures/localstorage')
  await clearState(page)
  // Use the real hook and native queue adapter with a simulated device plugin.
  await page.route('**/src/lib/nativeReminders.ts*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/import \{ LocalNotifications \} from [^;]+;/,
      `const LocalNotifications = {
        getPending: async () => ({notifications:[{id:123}]}),
        cancel: async ({notifications}) => document.body.dataset.cancelled = notifications[0].id,
        registerActionTypes: async () => {}, addListener: async () => ({remove(){}})
      };`)
    await route.fulfill({response,body})
  })
  await page.goto('/month')
  await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/store/settingsStore.ts'
    const {useSettingsStore} = await import(path)
    useSettingsStore.setState({enableDesktopNotifications:true})
  })
  await page.evaluate(async () => {
    const path = '/src/store/settingsStore.ts'
    const {useSettingsStore} = await import(path)
    Object.assign(Reflect.get(window, 'Capacitor'), {isNativePlatform: () => true})
    useSettingsStore.setState({enableDesktopNotifications:false})
  })
  await expect(page.locator('body')).toHaveAttribute('data-cancelled','123')
})
