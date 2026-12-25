import { test, expect, type Locator, type Page } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

/**
 * Resizing an event in the week or day grid has to reach the server (#360).
 * The new end used to be written to the local store only, so it survived a
 * reload while every other client kept the old time.
 *
 * The assertions are on the mock server's stored bytes.
 */

test.use({ timezoneId: 'Europe/Paris' })

const COLLECTION = '/dav/calendars/user/event-resize/'
const NOW = new Date('2026-11-03T10:00:00+01:00')
const TITLE = 'Stretch me'

async function stored(page: Page, baseURL: string): Promise<string> {
  try {
    const response = await page.request.get(
      `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(COLLECTION)}`
    )
    const resources = (await response.json()) as Record<string, string>
    const ics = Object.values(resources).find((body) => body.includes('UID:resize-event')) ?? ''
    return ics.replace(/\r\n[ \t]/g, '')
  } catch {
    return ''
  }
}

const vevent = (ics: string): string => ics.slice(ics.indexOf('BEGIN:VEVENT'))

async function seed(
  page: Page,
  baseURL: string,
  view: '/week' | '/day',
  times: { start: string; end: string }
): Promise<void> {
  await clearState(page)
  await page.clock.setFixedTime(NOW)
  await page.request.post(
    `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent(COLLECTION)}`
  )
  await page.request.put(`${baseURL}/mock-caldav${COLLECTION}resize-event.ics`, {
    data:
      'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\n' +
      'UID:resize-event\r\nDTSTAMP:20261103T090000Z\r\n' +
      `SUMMARY:${TITLE}\r\n` +
      `DTSTART${times.start}\r\nDTEND${times.end}\r\n` +
      'END:VEVENT\r\nEND:VCALENDAR\r\n',
  })
  await seedAccount(page, {
    id: 'event-resize-account',
    name: 'Mock',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [
      {
        id: 'cal-event-resize',
        name: 'Events',
        path: 'calendars/user/event-resize/',
        isDefault: true,
        color: '#2563EB',
        supportedComponents: ['VEVENT'],
      },
    ],
  })
  await page.goto(view)
}

const cards = (page: Page): Locator =>
  page.locator('[data-component="event-card"]', { hasText: TITLE })

async function dragHandle(page: Page, card: Locator, deltaY: number): Promise<void> {
  await expect(card).toBeVisible({ timeout: 15_000 })
  const handle = card.locator('[class*="resizeHandle"]')
  await handle.scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  const box = (await handle.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + deltaY, { steps: 10 })
  await page.mouse.up()
}

// One hour is 60px in these grids.
const ONE_HOUR = 60

const CASES = [
  {
    name: 'floating time',
    start: ':20261103T100000',
    end: ':20261103T110000',
    expected: 'DTEND:20261103T120000',
  },
  {
    name: 'UTC',
    start: ':20261103T090000Z',
    end: ':20261103T100000Z',
    expected: 'DTEND:20261103T110000Z',
  },
  {
    name: 'another time zone',
    start: ';TZID=America/New_York:20261103T040000',
    end: ';TZID=America/New_York:20261103T050000',
    expected: 'DTEND;TZID=America/New_York:20261103T060000',
  },
]

test.describe('resizing an event saves the new end', () => {
  // One shared collection: run in order, and keep going past a failure.
  test.describe.configure({ mode: 'default' })

  for (const view of ['/week', '/day'] as const) {
    for (const { name, start, end, expected } of CASES) {
      test(`${view}: ${name}`, async ({ page, baseURL }) => {
        await seed(page, baseURL!, view, { start, end })
        await dragHandle(page, cards(page).first(), ONE_HOUR)

        await expect.poll(() => stored(page, baseURL!), { timeout: 15_000 }).toContain(expected)
        // The start keeps its own form and value.
        expect(vevent(await stored(page, baseURL!))).toContain(`DTSTART${start}`)
      })
    }
  }

  test('a tap on the handle writes nothing', async ({ page, baseURL }) => {
    await seed(page, baseURL!, '/week', { start: ':20261103T100000', end: ':20261103T110000' })
    await dragHandle(page, cards(page).first(), 1)
    await page.waitForTimeout(1500)
    expect(await stored(page, baseURL!)).toContain('DTSTAMP:20261103T090000Z')
  })

  test('resizing past midnight saves the next day', async ({ page, baseURL }) => {
    await seed(page, baseURL!, '/week', { start: ':20261103T220000', end: ':20261103T230000' })
    await dragHandle(page, cards(page).first(), 2 * ONE_HOUR)

    await expect
      .poll(() => stored(page, baseURL!), { timeout: 15_000 })
      .toContain('DTEND:20261104T010000')
  })

  test('only the last day of an overnight event can be resized', async ({ page, baseURL }) => {
    // The first day's card ends at midnight, not at the event's end, so a
    // handle there would rewrite the end to the first day.
    await seed(page, baseURL!, '/week', { start: ':20261103T220000', end: ':20261104T100000' })
    await expect(cards(page)).toHaveCount(2, { timeout: 15_000 })
    await expect(cards(page).first().locator('[class*="resizeHandle"]')).toHaveCount(0)

    await dragHandle(page, cards(page).last(), ONE_HOUR)
    await expect
      .poll(() => stored(page, baseURL!), { timeout: 15_000 })
      .toContain('DTEND:20261104T110000')
    expect(await stored(page, baseURL!)).toContain('DTSTART:20261103T220000')
  })
})
