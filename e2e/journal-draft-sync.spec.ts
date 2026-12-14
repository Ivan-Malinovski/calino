import { test, expect } from '@playwright/test'
import { clearState, seedAccount, STORAGE_KEYS } from './fixtures/localstorage'

/**
 * A new journal entry is not sent to the server until something is typed into
 * it. A calendar's first full listing finishing in the meantime used to treat
 * the entry as deleted remotely, closing the editor.
 */

// Owned by this spec (see vite-caldav-mock.ts).
const PATH = 'calendars/user/j-draft/'

test('a new journal entry survives the first sync finishing', async ({ page, baseURL }) => {
  await clearState(page)
  await seedAccount(page, {
    id: 'journal-draft-account',
    name: 'Journal Draft Mock',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [{ id: 'j-draft', name: 'Journal Draft', path: PATH, isDefault: true }],
  })
  // The calendar is already known to the store, as after an earlier visit.
  await page.addInitScript(
    ({ calendarKey, settingsKey }) => {
      const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{"version":1}')
      const stored = read(calendarKey)
      const calendar = {
        id: 'j-draft',
        name: 'Journal Draft',
        color: '#34A853',
        isVisible: true,
        isDefault: true,
        supportedComponents: ['VJOURNAL'],
      }
      stored.state = { ...stored.state, calendars: [calendar], events: [] }
      localStorage.setItem(calendarKey, JSON.stringify(stored))
      const settings = read(settingsKey)
      settings.state = { ...settings.state, journalEnabled: true }
      localStorage.setItem(settingsKey, JSON.stringify(settings))
    },
    { calendarKey: STORAGE_KEYS.calendar, settingsKey: STORAGE_KEYS.settings }
  )

  // Hold the sync before it reads the local events, so that the entry is open
  // when it does and the race happens every time.
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let held = 0
  await page.route('**/mock-caldav/dav/calendars/user/', async (route) => {
    if (route.request().method() === 'PROPFIND') {
      held += 1
      await gate
    }
    await route.continue()
  })

  await page.goto('/journal')
  await expect.poll(() => held).toBeGreaterThan(0)
  await page.locator('[data-component="journal-new-entry"]').click()
  const title = page.getByPlaceholder('Title (optional)')
  await expect(title).toBeVisible()

  release()
  // The account is stamped once every calendar has been reconciled.
  await expect
    .poll(
      () =>
        page.evaluate((key) => {
          return JSON.parse(localStorage.getItem(key) ?? '[]')[0]?.lastSyncAt ?? null
        }, STORAGE_KEYS.accounts),
      { timeout: 30_000 }
    )
    .not.toBeNull()
  await expect(title).toBeVisible()
  await title.fill('Still here')
  await expect(page.locator('[data-component="journal-save-status"]')).toHaveText('Saved', {
    timeout: 15_000,
  })
})
