import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

const EVENT_ID = 'ics-export-event'
const EVENT_TITLE = 'ICS Export Event'
const EVENT_UID = 'ics-export-event@calino.test'

const START_HOUR = Math.min(new Date().getHours(), 20)

function todayLocal(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

async function seedEvent(page: Page): Promise<void> {
  const day = todayLocal()
  const hh = String(START_HOUR).padStart(2, '0')
  const endHh = String(START_HOUR + 1).padStart(2, '0')
  await page.addInitScript(
    ({ calendarKey, event }) => {
      try {
        if (sessionStorage.getItem('__calino_test_ics_export')) return
        sessionStorage.setItem('__calino_test_ics_export', '1')
        const raw = localStorage.getItem(calendarKey)
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 2 }
        const events = parsed.state?.events ?? []
        events.push(event)
        parsed.state = { ...(parsed.state ?? {}), events }
        localStorage.setItem(calendarKey, JSON.stringify(parsed))
      } catch {
        /* noop */
      }
    },
    {
      calendarKey: 'calino-storage',
      event: {
        id: EVENT_ID,
        uid: EVENT_UID,
        title: EVENT_TITLE,
        type: 'event',
        start: `${day}T${hh}:00:00`,
        end: `${day}T${endHh}:00:00`,
        isAllDay: false,
        calendarId: 'default',
      },
    }
  )
}

const card = (page: Page) =>
  page.locator('[data-component="event-card"]', { hasText: EVENT_TITLE }).first()

test.describe('ICS export', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
    await seedEvent(page)
  })

  test('downloads a single event as .ics from the event modal menu', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await card(page).click()
    await page
      .locator('[data-component="event-preview"]')
      .getByRole('button', { name: /Open event/i })
      .click()

    const footer = page.locator('[data-component="modal-footer"]')
    await expect(footer).toBeVisible()
    await footer.locator('[data-component="event-actions-menu-btn"]').click()

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      footer.locator('[data-component="export-event-ics"]').click(),
    ])

    expect(download.suggestedFilename()).toBe(`${EVENT_TITLE}.ics`)

    const stream = await download.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    const ics = Buffer.concat(chunks).toString('utf8')

    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain(`UID:${EVENT_UID}`)
    expect(ics).toContain(`SUMMARY:${EVENT_TITLE}`)
    expect(ics.match(/BEGIN:VCALENDAR/g)).toHaveLength(1)
  })

  test('downloads a whole calendar from the sidebar context menu', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()

    // The Calendars section starts collapsed on a fresh profile.
    const section = page.getByRole('button', { name: /^Calendars/ }).first()
    if ((await section.getAttribute('aria-expanded')) === 'false') await section.click()

    // The row is a <label> wrapping the visibility checkbox — it carries no
    // data-component of its own.
    const calendarRow = page
      .locator('label:has([data-component="calendar-visibility-toggle"])')
      .first()
    await calendarRow.click({ button: 'right' })

    const exportItem = page.locator('[data-component="export-calendar-ics"]')
    await expect(exportItem).toBeVisible()

    const [download] = await Promise.all([page.waitForEvent('download'), exportItem.click()])

    expect(download.suggestedFilename()).toMatch(/\.ics$/)

    const stream = await download.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    const ics = Buffer.concat(chunks).toString('utf8')

    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain(`SUMMARY:${EVENT_TITLE}`)
  })
})

const IMPORT_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Calino Test//EN
BEGIN:VEVENT
UID:dropped-event@calino.test
DTSTART:${todayLocal().replace(/-/g, '')}T${String(START_HOUR).padStart(2, '0')}3000
DTEND:${todayLocal().replace(/-/g, '')}T${String(START_HOUR).padStart(2, '0')}4500
SUMMARY:Dropped Event
END:VEVENT
END:VCALENDAR`

/**
 * A yearly all-day event whose source year is 0001, anchored on today's month
 * and day so an occurrence always lands in the visible week.
 */
function pre1000RecurringIcs(): string {
  const now = new Date()
  const start = new Date(Date.UTC(2001, now.getMonth(), now.getDate()))
  start.setUTCFullYear(1)
  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + 1)
  const stamp = (date: Date) =>
    `${String(date.getUTCFullYear()).padStart(4, '0')}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:invented-pre-1000-birthday',
    `DTSTART;VALUE=DATE:${stamp(start)}`,
    `DTEND;VALUE=DATE:${stamp(end)}`,
    'RRULE:FREQ=YEARLY',
    'SUMMARY:Invented historic birthday',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}

/**
 * Playwright can't drop an OS file onto the page, so the File and DataTransfer
 * are built inside the page and handed to a synthetic `drop`.
 */
async function dropIcsFile(page: Page, contents: string, fileName: string): Promise<void> {
  await page.evaluate(
    ({ contents, fileName }) => {
      const file = new File([contents], fileName, { type: 'text/calendar' })
      const dt = new DataTransfer()
      dt.items.add(file)
      window.dispatchEvent(
        Object.assign(new Event('dragenter', { bubbles: true, cancelable: true }), {
          dataTransfer: dt,
        })
      )
      window.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt })
      )
    },
    { contents, fileName }
  )
}

test.describe('ICS drag-and-drop import', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
  })

  test('drops a file, reviews it, and imports into the chosen calendar', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await dropIcsFile(page, IMPORT_ICS, 'dropped.ics')

    const modal = page.locator('[data-component="ics-import-modal"]')
    await expect(modal).toBeVisible()
    await expect(modal.getByText('Dropped Event')).toBeVisible()

    await modal.locator('[data-testid="ics-import-confirm"]').click()

    await expect(
      page.locator('[data-component="event-card"]', { hasText: 'Dropped Event' }).first()
    ).toBeVisible()
  })

  test('a file dropped in a browsing tab waits for takeover before import', async ({
    page,
    context,
  }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await page.keyboard.press('c')
    await page.locator('[data-component="event-title-input"]').fill('Open draft')
    const other = await context.newPage()
    await other.goto('/week')
    await other.locator('[data-date]').first().waitFor()
    const modal = other.locator('[data-component="ics-import-modal"]')
    const prompt = other.locator('[data-component="tab-handover"]')
    await dropIcsFile(other, IMPORT_ICS, 'dropped.ics')
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(prompt).toBeHidden()
    await expect(modal).toHaveCount(0)
    await dropIcsFile(other, IMPORT_ICS, 'dropped.ics')
    await prompt.getByRole('button', { name: 'Take over here' }).click()
    await expect(modal.getByText('Dropped Event')).toBeVisible()
    await modal.locator('[data-testid="ics-import-confirm"]').click()
    await expect(
      page.locator('[data-component="event-card"]', { hasText: 'Dropped Event' }).first()
    ).toBeVisible()
    await expect(page.locator('[data-component="tab-draft"]')).toBeVisible()
  })

  test('renders a recurring all-day event whose source year is below 1000', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await dropIcsFile(page, pre1000RecurringIcs(), 'historic-birthday.ics')

    const modal = page.locator('[data-component="ics-import-modal"]')
    await expect(modal.getByText('Invented historic birthday')).toBeVisible()
    await modal.locator('[data-testid="ics-import-confirm"]').click()

    await expect(
      page
        .locator('[data-component="event-card"]', { hasText: 'Invented historic birthday' })
        .first()
    ).toBeVisible()
  })

  test('ignores a dropped non-calendar file', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await page.evaluate(() => {
      const file = new File(['just text'], 'notes.txt', { type: 'text/plain' })
      const dt = new DataTransfer()
      dt.items.add(file)
      window.dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: dt })
      )
    })

    await expect(page.locator('[data-component="ics-import-modal"]')).toHaveCount(0)
  })
})

const FLIGHT_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Calino Test//EN
BEGIN:VEVENT
UID:flight-home@calino.test
DTSTART;TZID=Asia/Tokyo:20260708T170000
DTEND;TZID=America/Los_Angeles:20260708T100000
SUMMARY:Flight HND to LAX
END:VEVENT
END:VCALENDAR`

test.describe('ICS import of an event that ends in another zone', () => {
  test.use({ timezoneId: 'UTC' })

  test('shows a flight that lands at an earlier local time than it left', async ({ page }) => {
    await clearState(page)
    await page.clock.setFixedTime(new Date('2026-07-08T08:00:00Z'))
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()
    await dropIcsFile(page, FLIGHT_ICS, 'flight.ics')

    const modal = page.locator('[data-component="ics-import-modal"]')
    await expect(modal.getByText('Flight HND to LAX')).toBeVisible()
    await modal.locator('[data-testid="ics-import-confirm"]').click()

    // 17:00 in Tokyo is 08:00 UTC and 10:00 in Los Angeles is 17:00 UTC.
    const flight = page
      .locator('[data-component="event-card"]', { hasText: 'Flight HND to LAX' })
      .first()
    await expect(flight).toBeVisible()
    await flight.click()
    await expect(page.locator('[data-component="event-preview"]')).toContainText(
      /8:00 ?AM\s*[-–]\s*5:00 ?PM|08:00\s*[-–]\s*17:00/
    )
  })
})

// The way Evolution and GNOME Calendar write a series: the zone name has a
// vendor prefix, and the rule has a parameter.
const GNOME_SERIES_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Calino//Test//EN
BEGIN:VEVENT
UID:gnome-series@calino.test
SUMMARY:Weekly choir
DTSTART;TZID=/freeassociation.sourceforge.net/Europe/Berlin:20260708T190000
DTEND;TZID=/freeassociation.sourceforge.net/Europe/Berlin:20260708T200000
RRULE;X-EVOLUTION-ENDDATE=20260729T170000Z:FREQ=WEEKLY;COUNT=4;BYDAY=WE
END:VEVENT
END:VCALENDAR`

test.describe('ICS import of a series from GNOME Calendar', () => {
  test.use({ timezoneId: 'UTC' })

  test('shows the series in every week', async ({ page }) => {
    await clearState(page)
    await page.clock.setFixedTime(new Date('2026-07-08T08:00:00Z'))
    await page.goto('/month')
    await page.locator('[data-date]').first().waitFor()
    await dropIcsFile(page, GNOME_SERIES_ICS, 'choir.ics')

    const modal = page.locator('[data-component="ics-import-modal"]')
    await expect(modal.getByText('Weekly choir')).toBeVisible()
    await modal.locator('[data-testid="ics-import-confirm"]').click()

    const choir = page.locator('[data-component="event-card"]', { hasText: 'Weekly choir' })
    await expect(choir).toHaveCount(4)
    await choir.last().click()
    // 19:00 in Berlin is 17:00 UTC.
    await expect(page.locator('[data-component="event-preview"]')).toContainText(
      /5:00 ?PM\s*[-–]\s*6:00 ?PM|17:00\s*[-–]\s*18:00/
    )
  })
})

// Exchange can name a zone that only its own file defines.
const EXCHANGE_SERIES_ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Calino//Test//EN
BEGIN:VEVENT
UID:exchange-series@calino.test
SUMMARY:Team sync
DTSTART;TZID=Customized Time Zone:20260708T100000
DTEND;TZID=Customized Time Zone:20260708T110000
RRULE:FREQ=WEEKLY;COUNT=3
END:VEVENT
END:VCALENDAR`

test.describe('ICS import of a series in a zone only its file defines', () => {
  test.use({ timezoneId: 'UTC' })

  test('changes the time of all events', async ({ page }) => {
    await clearState(page)
    await page.clock.setFixedTime(new Date('2026-07-08T08:00:00Z'))
    await page.goto('/month')
    await page.locator('[data-date]').first().waitFor()
    await dropIcsFile(page, EXCHANGE_SERIES_ICS, 'sync.ics')

    const modal = page.locator('[data-component="ics-import-modal"]')
    await expect(modal.getByText('Team sync')).toBeVisible()
    await modal.locator('[data-testid="ics-import-confirm"]').click()

    const sync = page.locator('[data-component="event-card"]', { hasText: 'Team sync' })
    await expect(sync).toHaveCount(3)
    await sync.nth(1).click()
    const preview = page.locator('[data-component="event-preview"]')
    await preview.getByText(/10:00.*11:00/).click()
    // The start field. The end moves with it.
    await preview.locator('input').first().fill('14:00')
    await preview.locator('input').first().press('Enter')
    await page.getByRole('button', { name: 'All events' }).click()

    await sync.first().click()
    await expect(preview).toContainText(/2:00 ?PM\s*[-–]\s*3:00 ?PM|14:00\s*[-–]\s*15:00/)
  })
})

test.describe('ICS drop zone does not break internal drags', () => {
  test.beforeEach(async ({ page }) => {
    await clearState(page)
    await seedEvent(page)
  })

  test('dragging an event inside the grid still moves it', async ({ page }) => {
    await page.goto('/week')
    await page.locator('[data-date]').first().waitFor()

    const target = card(page)
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    expect(box).not.toBeNull()

    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 60, { steps: 10 })

    // The file overlay must never appear for an in-app drag.
    await expect(page.locator('[data-component="ics-drop-overlay"]')).toHaveCount(0)

    await page.mouse.up()
    await expect(page.locator('[data-component="ics-import-modal"]')).toHaveCount(0)
  })
})
