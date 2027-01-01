import { test, expect } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'
import ICAL from 'ical.js'

const COLLECTION = '/dav/calendars/user/conference-394/'
const cases = [
  {
    title: 'Standard conference',
    lines: [
      'CONFERENCE;LABEL="Team call";FEATURE=VIDEO,SCREEN:https://example.com/team',
      'X-GOOGLE-CONFERENCE:https://example.com/fallback',
    ],
    url: 'https://example.com/team',
    label: 'Team call',
  },
  {
    title: 'Google conference',
    lines: ['X-GOOGLE-CONFERENCE:https://example.com/google'],
    url: 'https://example.com/google',
    label: 'Join meeting',
  },
  {
    title: 'Valid fallback',
    lines: ['CONFERENCE:javascript:alert(1)', 'X-GOOGLE-CONFERENCE:http://example.com/fallback'],
    url: 'http://example.com/fallback',
    label: 'Join meeting',
  },
  {
    title: 'Unsafe conference',
    lines: [
      'CONFERENCE:javascript:alert(1)',
      'X-GOOGLE-CONFERENCE:https://example.com/meeting room',
    ],
  },
  { title: 'No conference', lines: [] },
]

function resource(day: string, item: (typeof cases)[number], i: number): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Synthetic client//EN',
    'BEGIN:VEVENT',
    `UID:conference-${i}`,
    `DTSTART:${day}T120000Z`,
    `DTEND:${day}T130000Z`,
    `SUMMARY:${item.title}`,
    ...item.lines,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
function properties(ics: string) {
  const event = new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent('vevent')!
  return event
    .getAllProperties()
    .filter((p) => ['conference', 'x-google-conference'].includes(p.name))
    .map((p) => p.toICALString())
}

test('real CalDAV meeting links open safely and preserve metadata when edited', async ({
  page,
  context,
  baseURL,
}) => {
  await clearState(page)
  await page.request.post(
    `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent(COLLECTION)}`
  )
  await seedAccount(page, {
    id: 'conference-account',
    name: 'Mock CalDAV',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [{ name: 'Conference', path: 'calendars/user/conference-394/', isDefault: true }],
  })
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '')
  const calendarUrl = `${baseURL}/mock-caldav${COLLECTION}`
  for (const [i, item] of cases.entries())
    expect(
      (
        await page.request.put(`${calendarUrl}conference-${i}.ics`, {
          data: resource(day, item, i),
        })
      ).ok()
    ).toBeTruthy()
  await context.route('https://example.com/**', (r) => r.fulfill({ body: 'Meeting' }))
  await context.route('http://example.com/**', (r) => r.fulfill({ body: 'Meeting' }))
  await page.goto('/month')
  await page.locator('[data-component="sync-all-calendars"]').click()
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const stored = JSON.parse((await window.readStored('calino-storage')) ?? '{}')
          return (stored.state?.events ?? []).map((e: { title: string }) => e.title)
        }),
      { timeout: 15000 }
    )
    .toEqual(expect.arrayContaining(cases.map((c) => c.title)))
  await page.goto('/week')
  for (const item of cases) {
    await page
      .locator('[data-component="event-card"]')
      .filter({ hasText: item.title })
      .first()
      .click()
    const preview = page.locator('[data-component="event-preview"]')
    const link = preview.locator('[data-component="conference-link"]')
    if (item.url) {
      await expect(link).toHaveAttribute('href', item.url)
      await expect(link).toHaveText(item.label!)
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      const popupPromise = context.waitForEvent('page')
      await link.click()
      const popup = await popupPromise
      await expect(popup).toHaveURL(item.url)
      await expect(popup.locator('body')).toHaveText('Meeting')
      expect(await popup.evaluate(() => window.opener)).toBeNull()
      await popup.close()
      await expect(preview).toBeVisible()
    } else await expect(link).toHaveCount(0)
    if (item === cases[0]) {
      await preview.getByRole('button', { name: /Open event/i }).click()
      await page.locator('[data-component="event-title-input"]').fill('Renamed conference')
      await page.locator('[data-component="modal-save"]').click()
      await expect
        .poll(
          async () => {
            const r = await page.request.get(
              `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(COLLECTION)}`
            )
            const stored = (await r.json()) as Record<string, string>
            return Object.values(stored).find((v) => v.includes('UID:conference-0')) ?? ''
          },
          { timeout: 15000 }
        )
        .toContain('SUMMARY:Renamed conference')
      const r = await page.request.get(
        `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(COLLECTION)}`
      )
      const stored = Object.values((await r.json()) as Record<string, string>).find((v) =>
        v.includes('UID:conference-0')
      )!
      expect(properties(stored)).toEqual(properties(resource(day, item, 0)))
    }
    await page.keyboard.press('Escape')
  }
})
