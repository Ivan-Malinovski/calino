import { test, expect, type Page } from '@playwright/test'
import { clearState, seedAccount, STORAGE_KEYS } from './fixtures/localstorage'

/**
 * Phase 3 — queued CalDAV edits are never lost.
 *
 * 1. An edit whose PUT fails (fault injection) survives locally, is queued,
 *    and lands once the server recovers.
 * 2. Stale metadata is retried once, but a conflicting remote edit is not overwritten.
 *
 * Owns the `/dav/calendars/user/sync-queue/` collection, like event-move owns
 * move-source/: resets scoped to it never race the specs sharing `personal/`.
 */

const SQ_PATH = '/dav/calendars/user/sync-queue/'
const CAL_SQ = 'cal-sync-queue'

interface StoreCalendarSeed {
  id: string
  name: string
  color: string
  isDefault?: boolean
}

/**
 * The calendar `<select>` in the event modal renders `calendarStore`
 * calendars, and `seedAccount` only primes the CalDAV calendar list. Seed
 * the store too so the select is populated before the first sync has run.
 */
async function seedStoreCalendars(page: Page, calendars: StoreCalendarSeed[]): Promise<void> {
  await page.addInitScript(
    ({ calendarKey, calendars }: { calendarKey: string; calendars: StoreCalendarSeed[] }) => {
      try {
        if (sessionStorage.getItem('__calino_test_sq_calendars')) return
        sessionStorage.setItem('__calino_test_sq_calendars', '1')
        const raw = localStorage.getItem(calendarKey)
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 1 }
        parsed.state = {
          ...(parsed.state ?? {}),
          calendars: calendars.map((calendar, index) => ({
            id: calendar.id,
            name: calendar.name,
            color: calendar.color,
            isVisible: true,
            isDefault: calendar.isDefault ?? index === 0,
            showTasksInViews: true,
            supportedComponents: ['VEVENT', 'VTODO', 'VJOURNAL'],
          })),
        }
        localStorage.setItem(calendarKey, JSON.stringify(parsed))
      } catch {
        /* noop */
      }
    },
    { calendarKey: STORAGE_KEYS.calendar, calendars }
  )
}

async function seedAccountSQ(page: Page, baseURL: string): Promise<void> {
  await seedAccount(page, {
    id: 'sync-queue-account',
    name: 'Mock A',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [
      {
        id: CAL_SQ,
        name: 'Sync Queue',
        path: 'calendars/user/sync-queue/',
        isDefault: true,
        color: '#4285F4',
        supportedComponents: ['VEVENT', 'VTODO', 'VJOURNAL'],
      },
    ],
  })
}

/**
 * Snapshot the mock's stored resources under a collection prefix.
 * Absorbs transient dev-server resets like event-move.spec.ts does.
 */
async function dump(
  page: Page,
  baseURL: string,
  prefix: string
): Promise<Record<string, string> | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await page.request.get(
        `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(prefix)}`
      )
      return (await response.json()) as Record<string, string>
    } catch {
      if (attempt === 2) return null
      await page.waitForTimeout(250)
    }
  }
  return null
}

const icalStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace('.000', '')

async function triggerSync(page: Page): Promise<void> {
  const syncButton = page.locator('[data-component="sync-all-calendars"]')
  await expect(syncButton).toBeEnabled({ timeout: 15_000 })
  await syncButton.click()
}

async function openEventModal(page: Page, title: string): Promise<void> {
  const card = page.locator('[data-component="event-card"]').filter({ hasText: title }).first()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await card.click()
  await page
    .locator('[data-component="event-preview"]')
    .getByRole('button', { name: /Open event/i })
    .click()
  await expect(page.locator('[data-component="event-calendar-select"]')).toBeVisible()
}

test.describe('queued edits survive failed writes', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async ({ page, baseURL }) => {
    await page.request.post(
      `${baseURL!}/mock-caldav/__test__/reset?prefix=${encodeURIComponent(SQ_PATH)}`
    )
  })

  test('a failed PUT replays without acknowledging a newer edit made during upload', async ({
    page,
    baseURL,
  }) => {
    await clearState(page)
    await seedAccountSQ(page, baseURL!)
    await seedStoreCalendars(page, [
      { id: CAL_SQ, name: 'Sync Queue', color: '#4285F4', isDefault: true },
    ])

    const start = new Date()
    start.setUTCHours(10, 0, 0, 0)
    await page.request.put(`${baseURL}/mock-caldav${SQ_PATH}queue-edit.ics`, {
      data: `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:queue-edit\r\nDTSTART:${icalStamp(start)}\r\nDTEND:${icalStamp(new Date(start.getTime() + 3_600_000))}\r\nSUMMARY:Queue edit event\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`,
    })

    await page.goto('/month')
    await triggerSync(page)
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: 'Queue edit event' })
    ).toBeVisible({ timeout: 15_000 })

    // Arm the fault injector: the next PUT to this collection returns 500.
    await page.request.post(
      `${baseURL}/mock-caldav/__test__/fail?method=PUT&prefix=${encodeURIComponent(SQ_PATH)}&count=1`
    )

    await openEventModal(page, 'Queue edit event')
    await page.locator('[data-component="event-title-input"]').fill('Queue edit event (edited)')
    await page.locator('[data-component="modal-save"]').click()

    // The edit survives locally even though the write failed.
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: 'Queue edit event (edited)' })
    ).toBeVisible({ timeout: 15_000 })

    const pending = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('calino_pending_changes') ?? '[]'))
    await expect.poll(pending).toHaveLength(1)
    const [original] = await pending()
    const url = `${baseURL}/mock-caldav${SQ_PATH}queue-edit.ics`
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let uploading = false
    await page.route(url, async (route) => {
      if (route.request().method() === 'PUT' && !uploading) {
        uploading = true
        await gate
      }
      await route.continue()
    })
    try {
      await triggerSync(page)
      await expect.poll(() => uploading).toBe(true)
      await openEventModal(page, 'Queue edit event (edited)')
      await page.locator('[data-component="event-title-input"]').fill('Newer edit')
      await page.locator('[data-component="modal-save"]').click()
      await expect.poll(pending).toMatchObject([
        {
          id: expect.not.stringMatching(original.id),
          data: expect.stringContaining('Newer edit'),
        },
      ])
    } finally {
      release()
    }
    await expect
      .poll(async () => (await page.request.get(url)).text())
      .toContain('SUMMARY:Queue edit event (edited)')
    await triggerSync(page)
    await expect
      .poll(async () => (await page.request.get(url)).text())
      .toContain('SUMMARY:Newer edit')
    await expect.poll(pending).toHaveLength(0)
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: 'Newer edit' })
    ).toBeVisible()
  })

  for (const reload of [false, true]) {
    test(`a second edit preserves server fields after PUT read-back fails${reload ? ' across reload' : ''}`, async ({
      page,
      baseURL,
    }) => {
      await clearState(page)
      await seedAccountSQ(page, baseURL!)
      await seedStoreCalendars(page, [{ id: CAL_SQ, name: 'Sync Queue', color: '#4285F4' }])
      const url = `${baseURL}/mock-caldav${SQ_PATH}read-back.ics`
      const start = new Date()
      start.setUTCHours(10, 0, 0, 0)
      await page.request.put(url, {
        data: [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VEVENT',
          'UID:read-back',
          `DTSTART:${icalStamp(start)}`,
          `DTEND:${icalStamp(new Date(+start + 3600000))}`,
          'SUMMARY:Read-back event',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n'),
      })
      await page.goto('/month')
      await triggerSync(page)
      await openEventModal(page, 'Read-back event')

      let firstPut = true
      let failedRead = false
      await page.route('**/mock-caldav' + SQ_PATH + '**', async (route) => {
        const request = route.request()
        const body = request.postData() ?? ''
        if (firstPut && request.method() === 'PUT' && request.url() === url) {
          firstPut = false
          const response = await route.fetch({
            postData: body.replace('END:VEVENT', 'X-SERVER-FIELD:preserved\r\nEND:VEVENT'),
          })
          await route.fulfill({ response, headers: { ...response.headers(), etag: 'W/"weak"' } })
        } else if (
          !failedRead &&
          request.method() === 'REPORT' &&
          body.includes('calendar-multiget')
        ) {
          failedRead = true
          await route.fulfill({ status: 503 })
        } else if (
          reload &&
          failedRead &&
          request.method() === 'REPORT' &&
          !body.includes('calendar-multiget')
        ) {
          // Keep startup sync from refreshing the unknown body; the next edit
          // must recover it from the persisted cache state itself.
          await route.fulfill({ status: 503 })
        } else {
          await route.continue()
        }
      })
      await page.locator('[data-component="event-title-input"]').fill('First edit')
      await page.locator('[data-component="modal-save"]').click()
      await expect.poll(() => failedRead).toBe(true)
      if (reload) {
        // Wait for the completed write before navigating away from its async work.
        await expect
          .poll(() =>
            page.evaluate(async (key) => {
              const events = JSON.parse((await window.readStored(key)) ?? '{}').state?.events ?? []
              return events.some(
                (event: { title: string; syncStatus?: string }) =>
                  event.title === 'First edit' && event.syncStatus === 'synced'
              )
            }, STORAGE_KEYS.calendar)
          )
          .toBe(true)
        await page.reload()
      }
      await openEventModal(page, 'First edit')
      await page.locator('[data-component="event-title-input"]').fill('Second edit')
      await page.locator('[data-component="modal-save"]').click()
      await expect
        .poll(async () => (await page.request.get(url)).text())
        .toContain('SUMMARY:Second edit')
      expect(await (await page.request.get(url)).text()).toContain('X-SERVER-FIELD:preserved')
    })
  }

  test('review a queue-only deletion and restore the latest server copy', async ({
    page,
    baseURL,
  }) => {
    await clearState(page)
    await seedAccountSQ(page, baseURL!)
    await seedStoreCalendars(page, [
      { id: CAL_SQ, name: 'Sync Queue', color: '#4285F4', isDefault: true },
    ])
    const start = new Date()
    start.setUTCHours(11, 0, 0, 0)
    const url = `${baseURL}/mock-caldav${SQ_PATH}deleted.ics`
    const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:deleted\r\nDTSTART:${icalStamp(start)}\r\nDTEND:${icalStamp(new Date(start.getTime() + 3600000))}\r\nSUMMARY:Server copy\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
    await page.request.put(url, { data: ics })
    await page.addInitScript(
      ({ url, calendarId }) => {
        if (sessionStorage.getItem('seed-deletion')) return
        sessionStorage.setItem('seed-deletion', '1')
        localStorage.setItem(
          'calino_pending_changes',
          JSON.stringify([
            {
              id: 'paused',
              type: 'delete',
              calendarId,
              eventId: 'deleted',
              retryCount: 0,
              conflict: true,
              timestamp: new Date().toISOString(),
              data: JSON.stringify({
                id: 'deleted',
                title: 'Removed offline',
                resourceHref: url,
                calendarId,
              }),
            },
          ])
        )
      },
      { url, calendarId: CAL_SQ }
    )
    await page.goto('/month')
    await page.locator('[data-component="sync-review"]').click()
    const dialog = page.getByRole('dialog', { name: 'Sync conflicts' })
    await expect(dialog.getByText('Removed offline')).toBeVisible()
    await dialog.getByRole('button', { name: 'Compare versions' }).click()
    await expect(dialog.getByText('Server copy')).toBeVisible()
    await page.request.put(url, { data: ics.replace('Server copy', 'Latest copy') })
    await dialog.getByRole('button', { name: 'Delete on server' }).click()
    await expect(page.locator('[data-component="sync-review"]')).toBeVisible()
    await page.locator('[data-component="sync-review"]').click()
    await dialog.getByRole('button', { name: 'Compare versions' }).click()
    await expect(dialog.getByText('Latest copy')).toBeVisible()
    await dialog.getByRole('button', { name: 'Use server version' }).click()
    await expect(page.locator('[data-component="sync-review"]')).toHaveCount(0)
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: 'Latest copy' })
    ).toBeVisible()
    expect(await (await page.request.get(url)).text()).toContain('SUMMARY:Latest copy')
  })

  test('server review tolerates a regenerated DTSTAMP but not an unseen edit', async ({
    page,
    baseURL,
  }) => {
    await clearState(page)
    await seedAccountSQ(page, baseURL!)
    await seedStoreCalendars(page, [{ id: CAL_SQ, name: 'Sync Queue', color: '#4285F4' }])
    const url = `${baseURL}/mock-caldav${SQ_PATH}review.ics`
    const start = new Date()
    start.setHours(12, 0, 0, 0)
    const local = { id: 'review', title: 'Offline edit', resourceHref: url, calendarId: CAL_SQ }
    await page.addInitScript((event) => {
      localStorage.setItem(
        'calino_pending_changes',
        JSON.stringify([
          {
            id: 'review-edit',
            type: 'update',
            calendarId: event.calendarId,
            eventId: event.id,
            retryCount: 0,
            conflict: true,
            timestamp: new Date().toISOString(),
            data: JSON.stringify(event),
          },
        ])
      )
    }, local)
    await page.goto('/day')
    const review = page.locator('[data-component="sync-review"]')
    await review.click()
    // A multiget without a strong ETag falls back to GET. Yandex regenerates
    // DTSTAMP and can reorder properties even when the version is unchanged.
    let title = 'First version'
    let etag = 'W/"first"'
    let reads = 0
    await page.route('**/mock-caldav' + SQ_PATH + '**', async (route) => {
      const request = route.request()
      if (request.method() === 'REPORT' && request.postData()?.includes('calendar-multiget')) {
        await route.fulfill({ status: 207, body: '<multistatus xmlns="DAV:"/>' })
      } else if (request.method() === 'GET' && request.url() === url) {
        const props = [`SUMMARY:${title}`, `DTSTART:${icalStamp(start)}`]
        if (++reads % 2 === 0) props.reverse()
        await route.fulfill({
          headers: { 'Content-Type': 'text/calendar', ETag: etag },
          body: [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'BEGIN:VEVENT',
            'UID:review',
            `DTSTAMP:${icalStamp(new Date(+start + reads * 1000))}`,
            ...props,
            `DTEND:${icalStamp(new Date(+start + 3600000))}`,
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n'),
        })
      } else await route.continue()
    })
    const dialog = page.getByRole('dialog', { name: 'Sync conflicts' })
    const compare = dialog.getByRole('button', { name: 'Compare versions' })
    const accept = dialog.getByRole('button', { name: 'Use server version' })
    await compare.click()
    await expect(dialog.getByText(title)).toBeVisible()
    title = 'Updated elsewhere'
    await accept.click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await compare.click()
    await expect(dialog.getByText(title)).toBeVisible()
    etag = 'W/"second"'
    await accept.click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await compare.click()
    await expect(dialog.getByText(title)).toBeVisible()
    await accept.click()
    await expect(review).toHaveCount(0)
    await expect(
      page.locator('[data-component="event-card"]').filter({ hasText: title })
    ).toBeVisible()
  })

  for (const changed of [false, true]) {
    const scenario = changed
      ? 'keeps both versions when the server body changed'
      : 'retries when only metadata changed'
    test(`a stale-etag 412 ${scenario}`, async ({ page, baseURL }) => {
      await clearState(page)
      await seedAccountSQ(page, baseURL!)
      await seedStoreCalendars(page, [
        { id: CAL_SQ, name: 'Sync Queue', color: '#4285F4', isDefault: true },
      ])

      // Day view: other specs put events dated today on the shared mock server,
      // and a full month cell hides the card behind "+N more".
      const start = new Date()
      start.setHours(12, 0, 0, 0)
      const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:stale-etag\r\nDTSTART:${icalStamp(start)}\r\nDTEND:${icalStamp(new Date(start.getTime() + 3_600_000))}\r\nSUMMARY:Stale etag event\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
      await page.request.put(`${baseURL}/mock-caldav${SQ_PATH}stale-etag.ics`, { data: ics })

      await page.goto('/day')
      await triggerSync(page)
      await expect(
        page.locator('[data-component="event-card"]').filter({ hasText: 'Stale etag event' })
      ).toBeVisible({ timeout: 15_000 })

      const url = `${baseURL}/mock-caldav${SQ_PATH}stale-etag.ics`
      await page.request.put(url, {
        data: changed ? ics.replace('Stale etag event', 'Other device') : ics,
      })

      await openEventModal(page, 'Stale etag event')
      await page.locator('[data-component="event-title-input"]').fill('Stale etag event (edited)')
      await page.locator('[data-component="modal-save"]').click()

      const pending = () =>
        page.evaluate(() => JSON.parse(localStorage.getItem('calino_pending_changes') ?? '[]'))
      await expect.poll(pending).toHaveLength(1)
      await triggerSync(page)
      if (changed) {
        await expect.poll(pending).toMatchObject([{ conflict: true }])
        await page.reload()
        await expect(
          page
            .locator('[data-component="event-card"]')
            .filter({ hasText: 'Stale etag event (edited)' })
        ).toBeVisible()
        expect(await (await page.request.get(url)).text()).toContain('SUMMARY:Other device')
        expect(await pending()).toMatchObject([{ conflict: true }])
        await page.locator('[data-component="sync-review"]').click()
        const dialog = page.getByRole('dialog', { name: 'Sync conflicts' })
        await dialog.getByRole('button', { name: 'Compare versions' }).click()
        await expect(dialog.getByText('Other device')).toBeVisible()
        await expect(dialog.locator('[data-field="title"]').getByText('Different')).toHaveCount(2)
        const starts = dialog.locator('[data-field="start"]')
        await expect(starts).toHaveCount(2)
        await expect(starts.first()).toContainText(/\d+:\d\d/)
        await expect(starts.first()).not.toContainText(/\d{4}-\d{2}-\d{2}/)
        await dialog.getByRole('button', { name: 'Replace server version' }).click()
        await expect.poll(pending).toHaveLength(0)
        expect(await (await page.request.get(url)).text()).toContain(
          'SUMMARY:Stale etag event (edited)'
        )
        return
      }

      await expect
        .poll(
          async () => {
            const bytes = (await dump(page, baseURL!, SQ_PATH)) ?? {}
            return Object.values(bytes).join('')
          },
          { timeout: 15_000 }
        )
        .toContain('SUMMARY:Stale etag event (edited)')

      // And the UI agrees.
      await expect(
        page
          .locator('[data-component="event-card"]')
          .filter({ hasText: 'Stale etag event (edited)' })
      ).toBeVisible({ timeout: 15_000 })
    })
  }
})
