import { test, expect, type Page } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

/**
 * Dragging a timed task in the week or day grid must move its DUE, not only
 * DTSTART.
 *
 * Leaving DUE behind while DTSTART moves forward produces a VTODO with DUE
 * before DTSTART. Nextcloud/sabre rejects that with HTTP 415 "DUE must occur
 * after DTSTART", which the pending-change queue then retries forever. The
 * assertions are on the mock server's stored bytes.
 */

test.use({ timezoneId: 'Europe/Paris' })

const COLLECTION = '/dav/calendars/user/task-drag/'
const NOW = new Date('2026-11-03T10:00:00+01:00')
const TITLE = 'Drag my due date'

async function dump(page: Page, baseURL: string): Promise<Record<string, string> | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await page.request.get(
        `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(COLLECTION)}`
      )
      return (await response.json()) as Record<string, string>
    } catch {
      if (attempt === 2) return null
      await page.waitForTimeout(250)
    }
  }
  return null
}

const stored = async (page: Page, baseURL: string): Promise<string> => {
  const resources = (await dump(page, baseURL)) ?? {}
  return Object.values(resources).find((ics) => ics.includes('UID:drag-task')) ?? ''
}

async function seed(
  page: Page,
  baseURL: string,
  view: '/week' | '/day' | '/month',
  times: { start?: string; due: string } = { due: '20261103T100000' }
) {
  await clearState(page)
  await page.clock.setFixedTime(NOW)
  await page.request.post(
    `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent(COLLECTION)}`
  )
  await page.request.put(`${baseURL}/mock-caldav${COLLECTION}drag-task.ics`, {
    data:
      'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\n' +
      'UID:drag-task\r\nDTSTAMP:20261103T090000Z\r\n' +
      `SUMMARY:${TITLE}\r\n` +
      (times.start ? `DTSTART:${times.start}\r\n` : '') +
      `DUE:${times.due}\r\n` +
      'STATUS:NEEDS-ACTION\r\nEND:VTODO\r\nEND:VCALENDAR\r\n',
  })
  await seedAccount(page, {
    id: 'task-drag-account',
    name: 'Mock',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [
      {
        id: 'cal-task-drag',
        name: 'Tasks',
        path: 'calendars/user/task-drag/',
        isDefault: true,
        color: '#16A34A',
        supportedComponents: ['VTODO'],
      },
    ],
  })
  await page.goto(view)
}

async function dragDownByOneHour(page: Page): Promise<void> {
  const card = page.locator('[data-component="event-card"]', { hasText: TITLE }).first()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await card.scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  const box = (await card.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.waitForTimeout(30)
  await page.mouse.down()
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(x + i * 3, y, { steps: 1 })
    await page.waitForTimeout(15)
  }
  await page.mouse.move(x, y + 60, { steps: 20 })
  await page.waitForTimeout(50)
  await page.mouse.up()
}

test.describe('dragging a timed task', () => {
  test.describe.configure({ mode: 'serial' })

  for (const view of ['/week', '/day'] as const) {
    test(`${view}: DUE moves with DTSTART and the stored VTODO stays valid`, async ({
      page,
      baseURL,
    }) => {
      await seed(page, baseURL!, view)
      await dragDownByOneHour(page)

      await expect
        .poll(() => stored(page, baseURL!), { timeout: 15_000 })
        .toContain('DUE:20261103T110000')
      const ics = (await stored(page, baseURL!)).replace(/\r\n[ \t]/g, '')
      // Start and due moved together, so no DTSTART is needed. A stale DUE
      // would have produced a DTSTART (after DUE) alongside the old DUE.
      expect(ics).not.toContain('DTSTART')
    })

    test(`${view}: DUE moves from the card's due day when DTSTART is earlier`, async ({
      page,
      baseURL,
    }) => {
      // The card sits in today's column at its 09:00 start time, not on the
      // previous day where DTSTART lives. A one-hour drag must move both by
      // one hour instead of adding the DTSTART→DUE day gap to DUE.
      await seed(page, baseURL!, view, { start: '20261102T090000', due: '20261103T170000' })
      await dragDownByOneHour(page)

      await expect
        .poll(() => stored(page, baseURL!), { timeout: 15_000 })
        .toContain('DUE:20261103T180000')
      const ics = (await stored(page, baseURL!)).replace(/\r\n[ \t]/g, '')
      expect(ics).toContain('DTSTART:20261102T100000')
    })
  }

  test('/month: a task with an earlier start date keeps the gap', async ({ page, baseURL }) => {
    await seed(page, baseURL!, '/month', { start: '20261102T090000', due: '20261103T170000' })
    const card = page.locator('[data-component="event-card"]', { hasText: TITLE }).first()
    await expect(card).toBeVisible({ timeout: 15_000 })
    const box = (await card.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const target = (await page.locator('[data-date="2026-11-05"]').first().boundingBox())!
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 15, y, { steps: 5 })
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 })
    await page.waitForTimeout(50)
    await page.mouse.up()

    await expect
      .poll(() => stored(page, baseURL!), { timeout: 15_000 })
      .toContain('DUE:20261105T170000')
    expect(await stored(page, baseURL!)).toContain('DTSTART:20261104T090000')
  })
})
