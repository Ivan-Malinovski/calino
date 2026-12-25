import { test, expect, type Page } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

/**
 * Edits that used to stop at the local store: renaming or deleting a category,
 * applying auto-categorize rules, the categories a rule adds on save, and a
 * JSON import. The assertions are on the mock server's stored bytes.
 */

const COLLECTION = '/dav/calendars/user/local-edit/'
const NOW = new Date('2026-11-03T10:00:00Z')

async function resources(page: Page, baseURL: string): Promise<string[]> {
  try {
    const response = await page.request.get(
      `${baseURL}/mock-caldav/__test__/dump?prefix=${encodeURIComponent(COLLECTION)}`
    )
    return Object.values((await response.json()) as Record<string, string>).map((ics) =>
      ics.replace(/\r\n[ \t]/g, '')
    )
  } catch {
    return []
  }
}

/** The CATEGORIES of the stored event with this title; null while it is absent. */
async function categoriesOf(page: Page, baseURL: string, title: string): Promise<string | null> {
  const ics = (await resources(page, baseURL)).find((body) => body.includes(`SUMMARY:${title}`))
  if (!ics) return null
  return /^CATEGORIES:(.*)$/m.exec(ics)?.[1]?.trim() ?? ''
}

async function seed(
  page: Page,
  baseURL: string,
  options: {
    events: Array<{ uid: string; title: string; categories?: string }>
    rules?: Array<{ id: string; keywords: string[]; categoryId: string }>
  }
): Promise<void> {
  await clearState(page)
  await page.clock.setFixedTime(NOW)
  await page.request.post(
    `${baseURL}/mock-caldav/__test__/reset?prefix=${encodeURIComponent(COLLECTION)}`
  )
  for (const { uid, title, categories } of options.events) {
    await page.request.put(`${baseURL}/mock-caldav${COLLECTION}${uid}.ics`, {
      data:
        'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\n' +
        `UID:${uid}\r\nDTSTAMP:20261103T090000Z\r\nSUMMARY:${title}\r\n` +
        'DTSTART:20261103T110000Z\r\nDTEND:20261103T120000Z\r\n' +
        (categories ? `CATEGORIES:${categories}\r\n` : '') +
        'END:VEVENT\r\nEND:VCALENDAR\r\n',
    })
  }
  await page.addInitScript((rules) => {
    if (sessionStorage.getItem('__local_edit_categories')) return
    sessionStorage.setItem('__local_edit_categories', '1')
    const raw = localStorage.getItem('calino-storage')
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 2 }
    parsed.state.categories = [
      { id: 'cat-work', name: 'Work', color: '#2563EB' },
      { id: 'cat-gym', name: 'Gym', color: '#16A34A' },
    ]
    parsed.state.autoCategoryRules = rules
    localStorage.setItem('calino-storage', JSON.stringify(parsed))
  }, options.rules ?? [])
  await seedAccount(page, {
    id: 'local-edit-account',
    name: 'Mock',
    serverUrl: `${baseURL}/mock-caldav/dav/`,
    username: 'user',
    password: 'pass',
    calendars: [
      {
        id: 'cal-local-edit',
        name: 'Events',
        path: 'calendars/user/local-edit/',
        isDefault: true,
        color: '#2563EB',
        supportedComponents: ['VEVENT'],
      },
    ],
  })
}

/** Open the app and wait for the seeded events before leaving for Settings. */
async function openCategorySettings(page: Page, title: string): Promise<void> {
  await page.goto('/week')
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 15_000 })
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Categories' }).click()
}

async function addRule(page: Page, keyword: string, categoryId: string): Promise<void> {
  await page.locator('[data-action="add-auto-rule"]').click()
  const keywords = page.getByRole('textbox', { name: 'Add keyword' })
  await keywords.fill(keyword)
  await keywords.press('Enter')
  await page
    .getByRole('combobox', { name: 'Select category for new rule' })
    .selectOption(categoryId)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
}

const row = (page: Page, name: string) =>
  page.locator(`[data-component="category-row"][data-category-name="${name}"]`)

test.describe('local edits reach the server', () => {
  // One shared collection: run in order, and keep going past a failure.
  test.describe.configure({ mode: 'default' })

  const tagged = { uid: 'tagged', title: 'Tagged meeting', categories: 'Work' }

  test('renaming a category rewrites it on the server', async ({ page, baseURL }) => {
    await seed(page, baseURL!, { events: [tagged] })
    await openCategorySettings(page, tagged.title)

    await row(page, 'Work').getByText('Work', { exact: true }).click()
    const input = page.getByRole('textbox', { name: 'Category name' })
    await input.fill('Office')
    await input.press('Enter')

    await expect.poll(() => categoriesOf(page, baseURL!, tagged.title)).toBe('Office')
  })

  test('renaming from the color picker rewrites it on the server', async ({ page, baseURL }) => {
    await seed(page, baseURL!, { events: [tagged] })
    await openCategorySettings(page, tagged.title)

    await row(page, 'Work').getByText('Work', { exact: true }).click()
    await page.getByRole('textbox', { name: 'Category name' }).fill('Office')
    await page.locator('input[type="color"][aria-label*="Work"]').fill('#ff0000')

    await expect.poll(() => categoriesOf(page, baseURL!, tagged.title)).toBe('Office')
  })

  test('deleting a category removes it on the server', async ({ page, baseURL }) => {
    await seed(page, baseURL!, { events: [tagged] })
    await openCategorySettings(page, tagged.title)

    await row(page, 'Work')
      .getByRole('button', { name: /delete/i })
      .click()

    await expect.poll(() => categoriesOf(page, baseURL!, tagged.title)).toBe('')
  })

  test('applying rules saves every match, with all of its categories', async ({
    page,
    baseURL,
  }) => {
    await seed(page, baseURL!, {
      events: [
        { uid: 'one', title: 'Lift at the office' },
        { uid: 'two', title: 'Lunch' },
      ],
    })
    await openCategorySettings(page, 'Lunch')
    // Added after the events arrived, so only "apply to existing" can tag them.
    await addRule(page, 'office', 'cat-work')
    await addRule(page, 'lift', 'cat-gym')
    await page.locator('[data-action="apply-rules-to-existing"]').click()

    await expect
      .poll(() => categoriesOf(page, baseURL!, 'Lift at the office'))
      .toMatch(/^(Work,Gym|Gym,Work)$/)
    expect(await categoriesOf(page, baseURL!, 'Lunch')).toBe('')
  })

  test('a new event is saved with the category its title earns', async ({ page, baseURL }) => {
    await seed(page, baseURL!, {
      events: [],
      rules: [{ id: 'r2', keywords: ['lift'], categoryId: 'cat-gym' }],
    })
    await page.goto('/week')
    await expect(page.locator('[data-component="header"]')).toBeVisible()
    await page.keyboard.press('c')
    await page.locator('[data-component="event-title-input"]').fill('Lift session')
    await page
      .locator('[data-component="modal-card"] select')
      .filter({ hasText: 'Offline calendar' })
      .selectOption({ label: 'Events' })
    await page.locator('[data-component="modal-save"]').click()

    await expect.poll(() => categoriesOf(page, baseURL!, 'Lift session')).toBe('Gym')
  })

  test('a JSON import is written to the calendar', async ({ page, baseURL }) => {
    await seed(page, baseURL!, { events: [tagged] })
    await openCategorySettings(page, tagged.title)
    await page.getByRole('button', { name: 'Data', exact: true }).click()

    await page.locator('input[type="file"][accept=".json,.ics"]').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          events: [
            {
              id: 'imported-event',
              calendarId: 'cal-local-edit',
              title: 'Imported dinner',
              start: '2026-11-04T18:00:00.000Z',
              end: '2026-11-04T19:00:00.000Z',
              isAllDay: false,
            },
          ],
        })
      ),
    })

    await expect.poll(() => categoriesOf(page, baseURL!, 'Imported dinner')).not.toBeNull()
  })
})
