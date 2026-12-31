import { expect, test } from '@playwright/test'
import { clearState, STORAGE_KEYS } from './fixtures/localstorage'

/**
 * The event cache lives in IndexedDB so that a large account does not run into
 * localStorage's quota (#336).
 */

/** Well past the ~5MB a browser allows one origin in localStorage. */
const LARGE_EVENT_COUNT = 14_000

function today(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, '0')}`
}

test.describe('Event cache storage', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
  })

  for (const missed of [false, true]) {
    test(`reset without IndexedDB clears a ${missed ? 'suspended' : 'live'} tab before it can write`, async ({
      page,
      context,
    }) => {
      await context.addInitScript(() =>
        Object.defineProperty(window, 'indexedDB', { value: undefined })
      )
      await page.goto('/month')
      const grid = '[data-component="calendar-grid"]'
      const title = '[data-component="event-title-input"]'
      // This source-only spec can be the first to load the unbundled app.
      await expect(page.locator(grid).first()).toBeVisible({ timeout: 20_000 })
      await page.keyboard.press('c')
      await page.locator(title).fill('Before reset')
      await page.locator(title).press('Enter')
      await expect(page.locator(grid).getByText('Before reset').first()).toBeVisible()
      await page.goto('/settings?tab=data')
      const reset = page.locator('[data-action="reset-app"]')
      await expect(reset).toBeVisible()
      const other = await context.newPage()
      if (missed) {
        // A suspended document can acquire the writer lock before it sees reset.
        await other.addInitScript(() => {
          window.BroadcastChannel = class extends BroadcastChannel {
            constructor(name: string) {
              super(name)
              this.addEventListener('message', (event) => {
                if (event.data?.type === 'reset') event.stopImmediatePropagation()
              })
            }
          }
        })
      }
      await other.goto('/month')
      const calendar = other.locator(grid).first()
      await expect(calendar.getByText('Before reset').first()).toBeVisible()
      page.on('dialog', (dialog) => dialog.accept())
      const reload = other.waitForEvent('framenavigated')
      await Promise.all([page.waitForEvent('framenavigated'), reset.click()])
      if (missed) {
        await page.waitForLoadState('domcontentloaded')
        await page.close()
      }
      await reload
      await expect(calendar).toBeVisible()
      await expect(calendar.getByText('Before reset')).toHaveCount(0)
      if (!missed) await page.close()
      await other.keyboard.press('c')
      await other.locator(title).fill('After reset')
      await other.locator(title).press('Enter')
      await expect(calendar.getByText('After reset').first()).toBeVisible()
      await other.reload()
      await expect(calendar.getByText('After reset').first()).toBeVisible()
      await expect(calendar.getByText('Before reset')).toHaveCount(0)
    })
  }

  for (const fallback of ['legacy writer', 'plain HTTP']) {
    test(`a second tab waits and hydrates only after handoff (fallback: ${fallback})`, async ({
      page,
      context,
    }) => {
      if (fallback === 'plain HTTP')
        await context.addInitScript(() =>
          Object.defineProperty(navigator, 'locks', { value: undefined })
        )
      else {
        // A writer from before #375 does not announce a compatible reader protocol.
        await page.addInitScript(() =>
          Object.defineProperty(crypto, 'randomUUID', { value: undefined })
        )
      }
      await page.goto('/')
      await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()
      const waiting = await context.newPage()
      await waiting.goto('/')
      const notice = waiting.locator('[data-component="tab-notice"]')
      await expect(notice.getByRole('heading')).toContainText('another tab')
      await expect(notice.getByText('Calino', { exact: true })).toHaveCount(0)
      await expect(notice).toContainText('open automatically')
      await expect(waiting.getByRole('alert')).toHaveCount(0)
      await notice.getByRole('button', { name: 'Highlight active tab' }).click()
      await expect(page).toHaveTitle(/^◆ Calino/)
      await expect(notice.getByRole('status')).toContainText('◆ Calino')
      await expect(waiting.locator('[data-component="calendar-grid"]')).toHaveCount(0)
      await page.evaluate(async () => {
        const path = '/src/store/calendarStore.ts'
        const { useCalendarStore } = await import(path)
        const now = new Date()
        useCalendarStore.getState().addEvent({
          id: 'first-tab',
          calendarId: 'default',
          title: 'Saved during wait',
          start: now.toISOString(),
          end: new Date(+now + 60000).toISOString(),
          isAllDay: false,
        })
        const cache = '/src/lib/cacheStorage.ts'
        if (!(await (await import(cache)).isCacheSaved('calino-storage')))
          throw new Error('Save failed')
      })
      await page.close()
      await expect(notice).toHaveCount(0)
      await expect(waiting).toHaveTitle(/^Calino/)
      await expect(
        waiting
          .locator('[data-component="event-card"]')
          .filter({ hasText: 'Saved during wait' })
          .first()
      ).toBeVisible()
    })
  }

  test('prevents edits if a migrated cache is inaccessible and offers a retry', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('blocked-once')) return
      sessionStorage.setItem('blocked-once', '1')
      localStorage.setItem('calino-cache-saved:calino-storage', '1')
      Object.defineProperty(window, 'indexedDB', { value: undefined })
    })
    await page.goto('/')
    await expect(page.getByRole('alert')).toContainText('Storage error')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()
  })

  test('moves a cache left in localStorage to IndexedDB and keeps it', async ({ page }) => {
    const date = today()
    await page.addInitScript(
      ({ key, date }) => {
        if (sessionStorage.getItem('__calino_test_legacy_cache')) return
        sessionStorage.setItem('__calino_test_legacy_cache', '1')
        localStorage.setItem(
          key,
          JSON.stringify({
            state: {
              events: [
                {
                  id: 'legacy-event',
                  calendarId: 'default',
                  title: 'Carried over',
                  start: `${date}T10:00:00`,
                  end: `${date}T11:00:00`,
                  isAllDay: false,
                },
              ],
            },
            version: 2,
          })
        )
      },
      { key: STORAGE_KEYS.calendar, date }
    )
    await page.goto('/')

    const card = page.locator('[data-component="event-card"]').filter({ hasText: 'Carried over' })
    await expect(card.first()).toBeVisible()
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEYS.calendar))
      .toBeNull()

    await page.reload()
    await expect(card.first()).toBeVisible()
  })

  // IndexedDB writes are asynchronous, unlike the localStorage ones they replace.
  test('keeps a change made right before a reload', async ({ page }) => {
    const section = page.locator('[data-component="calendar-section-toggle"]')
    const toggle = page.locator('[data-component="calendar-visibility-toggle"]').first()
    const showCalendars = async (): Promise<void> => {
      await expect(section).toBeVisible()
      if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click()
    }

    await page.goto('/')
    await showCalendars()
    await expect(toggle).toBeChecked()

    await toggle.click()
    await page.reload()

    await showCalendars()
    await expect(toggle).not.toBeChecked()
  })

  test('keeps an account too large for localStorage across a reload', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()

    // Written where the app keeps it: localStorage could not hold a seed this big.
    const bytes = await page.evaluate(
      async ({ key, date, count }) => {
        const events = Array.from({ length: count }, (_, index) => ({
          id: `bulk-${index}`,
          calendarId: 'default',
          title: `Imported ${index}`,
          description: 'x'.repeat(400),
          start: index === 0 ? `${date}T10:00:00` : '2001-03-04T10:00:00',
          end: index === 0 ? `${date}T11:00:00` : '2001-03-04T11:00:00',
          isAllDay: false,
        }))
        const value = JSON.stringify({ state: { events }, version: 2 })
        await new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('calino-cache')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const transaction = open.result.transaction('entries', 'readwrite')
            transaction.objectStore('entries').put({ name: key, value })
            transaction.onerror = () => reject(transaction.error)
            transaction.oncomplete = () => {
              open.result.close()
              resolve()
            }
          }
        })
        return value.length
      },
      { key: STORAGE_KEYS.calendar, date: today(), count: LARGE_EVENT_COUNT }
    )
    expect(bytes).toBeGreaterThan(6_000_000)

    await page.reload()
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: 'Imported 0' }).first()
    ).toBeVisible()
    await expect(page.getByText('Storage is full. Your data may not be saved.')).toBeHidden()

    // A write this size is thrown away by a reload unless it was committed.
    const section = page.locator('[data-component="calendar-section-toggle"]')
    const toggle = page.locator('[data-component="calendar-visibility-toggle"]').first()
    if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click()
    // Clicked and reloaded from inside the page: a Playwright click followed by
    // `reload()` leaves the write enough time to land either way.
    const reloaded = page.waitForEvent('load')
    await toggle.evaluate((checkbox: HTMLElement) => {
      checkbox.click()
      setTimeout(() => location.reload(), 0)
    })
    await reloaded
    await expect(section).toBeVisible()
    if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click()
    await expect(toggle).not.toBeChecked()
  })
})

test('a missing foreground chunk on plain HTTP releases ownership and offers a retry', async ({ page, context }) => {
  await clearState(page)
  await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
  await page.route(/\/foreground\.tsx(?:\?.*)?$/, (route) => route.abort())
  await page.goto('/month')
  await expect(page.locator('[data-component="tab-notice"]').getByRole('button', { name: 'Try again' })).toBeVisible()
  const second = await context.newPage()
  await second.goto('/month')
  await expect(second.locator('[data-component="calendar-grid"]').first()).toBeVisible()
})
