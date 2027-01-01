import { test, expect, type Page } from '@playwright/test'
import { clearState, seedRecurringEvent, seedAccount } from './fixtures/localstorage'
import { format, subDays } from 'date-fns'

const address = 'Test Street, Test City'
async function setup(page: Page) {
  const calls = { queries: [] as string[], maps: 0 }
  await page.route('https://api.geoapify.com/**', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('text') || ''
    calls.queries.push(query)
    await route.fulfill({
      json: {
        results: Array.from({ length: 5 }, (_, i) => ({
          formatted:
            query === 'Test Street' && !i ? address : query + ' number ' + (i + 1) + ', Test City',
          lat: 55.67 + i * 0.001,
          lon: 12.56,
        })),
      },
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.route('https://tiles.openfreemap.org/**', async (route) => {
    calls.maps++
    await route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#abc' } }],
      },
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.goto('/settings')
  await page.getByLabel('Geoapify API key').fill('synthetic-key')
  const settings = page.locator('[data-setting="location-search"]')
  await settings.getByRole('button', { name: 'Enable' }).click()
  await expect(settings.getByRole('button', { name: 'Disable' })).toBeVisible()
  await expect(settings.getByRole('link', { name: 'Geoapify', exact: true })).toHaveAttribute(
    'href',
    'https://www.geoapify.com/'
  )
  await expect(settings.getByRole('link', { name: 'OpenStreetMap', exact: true })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/copyright'
  )

  await page.goto('/week')
  await page.locator('[data-date]').first().waitFor()
  return calls
}
const preview = (page: Page) => page.locator('[data-component="event-preview"]')
const input = (page: Page) => page.locator('[data-component="event-preview-location-input"]')
const edit = (page: Page) => preview(page).getByRole('button', { name: 'Edit location' }).click()
const save = (page: Page) => preview(page).getByRole('button', { name: 'Save changes' }).click()
async function select(page: Page) {
  await input(page).fill('Test Street')
  await page.getByRole('option', { name: address }).click()
}

test('inline editor: accessible pinned attribution, selected place commits, cancellation and manual entry stay safe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 610 })
  await clearState(page)
  const calls = await setup(page)
  await page.keyboard.press('c')
  const modal = page.getByRole('dialog')
  await modal.locator('[data-component="event-title-input"]').fill('Quick edit address')
  await modal.locator('[data-component="modal-save"]').click()
  await page
    .locator('[data-component="event-card"]', { hasText: 'Quick edit address' })
    .first()
    .click()
  await edit(page)
  await expect(input(page)).toBeFocused()
  await input(page).fill('Test Street')
  const menu = page.locator('[data-component="location-picker-options"]')
  const attribution = page.locator('[data-component="location-picker-attribution"]')
  await expect(page.getByRole('option')).toHaveCount(5)
  await expect(
    page.getByRole('option', { name: address }).locator('[data-component="location-query-match"]')
  ).toHaveText('Test Street')
  await expect(attribution).toBeVisible()
  const searchInfo = attribution.locator('summary')
  await expect(searchInfo).toHaveAccessibleName('Search credits')
  await expect(attribution.getByRole('link')).toHaveCount(0)
  const collapsedMenu = (await menu.boundingBox())!
  const listbox = page.getByRole('listbox')
  const collapsedList = (await listbox.boundingBox())!
  const collapsedInfo = (await searchInfo.boundingBox())!
  // No dedicated credit row: the list fills the dropdown height and the
  // icon floats over its reserved end gutter. The last visible row's label
  // cannot overlap the icon, even when the list scrolls.
  expect(collapsedMenu.height - collapsedList.height).toBeLessThanOrEqual(3)
  expect(collapsedInfo.y + collapsedInfo.height).toBeGreaterThan(collapsedList.y)
  expect(collapsedInfo.x + collapsedInfo.width).toBeLessThanOrEqual(
    collapsedMenu.x + collapsedMenu.width
  )
  expect(collapsedInfo.y + collapsedInfo.height).toBeLessThanOrEqual(
    collapsedMenu.y + collapsedMenu.height
  )
  const textRight = await listbox
    .getByRole('option')
    .first()
    .evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.right - Number.parseFloat(getComputedStyle(el).paddingInlineEnd)
    })
  expect(textRight).toBeLessThanOrEqual(collapsedInfo.x + 1)
  await searchInfo.click()
  await expect(attribution.getByRole('link', { name: 'Geoapify' })).toHaveAttribute(
    'href',
    'https://www.geoapify.com/'
  )
  await expect(attribution.getByRole('link', { name: 'OpenStreetMap' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/copyright'
  )
  await expect(input(page)).toHaveValue('Test Street')
  await expect(page.getByRole('option')).toHaveCount(5)
  await searchInfo.click()
  await expect(attribution.getByRole('link')).toHaveCount(0)
  await input(page).press('Tab')
  await expect(searchInfo).toBeFocused()
  await searchInfo.press('Enter')
  await expect(attribution.getByRole('link', { name: 'Geoapify' })).toBeVisible()
  await searchInfo.press('Tab')
  await expect(attribution.getByRole('link', { name: 'Geoapify' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(attribution.getByRole('link', { name: 'OpenStreetMap' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(input(page)).toBeFocused()
  await expect(menu).toHaveCount(0)
  await input(page).fill('Test Stree')
  await input(page).fill('Test Street')
  await expect(page.getByRole('option')).toHaveCount(5)
  await expect(attribution.getByRole('link')).toHaveCount(0)

  const menuBox = (await menu.boundingBox())!
  const attributionBox = (await attribution.boundingBox())!
  expect(attributionBox.y + attributionBox.height).toBeLessThanOrEqual(
    menuBox.y + menuBox.height + 1
  )
  expect(attributionBox.y + attributionBox.height).toBeLessThanOrEqual(610)
  await input(page).press('ArrowDown')
  await input(page).press('ArrowDown')
  await input(page).press('ArrowDown')
  await input(page).press('ArrowDown')
  await input(page).press('ArrowDown')
  await expect(attribution).toBeInViewport({ ratio: 1 })
  await input(page).press('ArrowUp')
  await input(page).press('ArrowUp')
  await input(page).press('ArrowUp')
  await input(page).press('ArrowUp')
  await input(page).press('Enter')
  await expect(input(page)).toHaveValue(address)
  await save(page)
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toBeVisible()
  expect(calls.maps).toBe(0)
  await preview(page).getByRole('button', { name: 'Show map' }).click()
  await expect(preview(page).locator('canvas')).toBeVisible()
  const credits = preview(page).locator('[data-component="location-map-attribution"]')
  const info = credits.locator('summary')
  await expect(info).toBeVisible()
  await expect(credits.getByRole('link')).toHaveCount(0)
  await info.focus()
  await page.keyboard.press('Enter')
  await expect(credits.getByRole('link', { name: 'OpenFreeMap' })).toBeVisible()
  await expect(credits.getByRole('link', { name: 'OpenMapTiles' })).toHaveAttribute(
    'href',
    'https://openmaptiles.org/'
  )
  await expect(credits.getByRole('link', { name: 'OpenStreetMap' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/copyright'
  )
  await page.keyboard.press('Enter')
  await expect(credits.getByRole('link')).toHaveCount(0)
  await expect.poll(() => calls.maps).toBeGreaterThan(0)
  await preview(page).getByRole('button', { name: 'Hide map' }).click()

  await edit(page)
  await input(page).fill('Another street')
  await page.getByRole('option').first().click()
  await input(page).press('Escape')
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toBeVisible()
  await expect(preview(page)).toContainText(address)
  await edit(page)
  await input(page).fill('//192.0.2.1/meeting-secret')
  await page.waitForTimeout(600)
  expect(calls.queries).not.toContain('//192.0.2.1/meeting-secret')
  await save(page)
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toHaveCount(0)
})

test('point selected for one recurrence is not inherited by other occurrences', async ({
  page,
}) => {
  await clearState(page)
  const start = format(subDays(new Date(), 7), 'yyyy-MM-dd')
  await seedRecurringEvent(page, {
    id: 'quick-recurring',
    title: 'Quick recurring',
    startDate: start,
    endDate: start,
    startTime: '10:00',
    endTime: '11:00',
    frequency: 'daily',
    interval: 1,
  })
  const calls = await setup(page)
  const cards = page.locator('[data-component="event-card"]', { hasText: 'Quick recurring' })
  await expect(cards.first()).toBeVisible()
  await cards.nth(1).click()
  await edit(page)
  await select(page)
  await save(page)
  await page.getByRole('button', { name: 'This event only' }).click()
  await expect(preview(page)).toHaveCount(0)
  await cards.nth(1).click()
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toBeVisible()
  expect(calls.maps).toBe(0)
  await page.keyboard.press('Escape')
  await cards.first().click()
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toHaveCount(0)
})

test('remote date and ETag changes invalidate a selected point awaiting recurrence scope', async ({
  page,
  baseURL,
}) => {
  await clearState(page)
  const collection = '/dav/calendars/user/quick-edit-stale/'
  const resource = baseURL + '/mock-caldav' + collection + 'stale.ics'
  await page.request.post(
    baseURL + '/mock-caldav/__test__/reset?prefix=' + encodeURIComponent(collection)
  )
  await seedAccount(page, {
    id: 'quick-edit-stale',
    name: 'Mock Calendar',
    serverUrl: baseURL + '/mock-caldav/dav/',
    username: 'user',
    password: 'pass',
    calendars: [
      { name: 'Quick edit stale', path: 'calendars/user/quick-edit-stale/', isDefault: true },
    ],
  })
  const day = format(subDays(new Date(), 7), 'yyyyMMdd')
  const ics = (later = false) =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Test//EN',
      'BEGIN:VEVENT',
      'UID:quick-edit-stale',
      'SUMMARY:Remote recurring stale',
      'DTSTART:' + day + (later ? 'T120000Z' : 'T100000Z'),
      'DTEND:' + day + (later ? 'T130000Z' : 'T110000Z'),
      'RRULE:FREQ=DAILY',
      'LOCATION:Original location',
      'SEQUENCE:' + (later ? '1' : '0'),
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
  expect((await page.request.put(resource, { data: ics() })).ok()).toBeTruthy()
  await setup(page)
  const sync = page.locator('[data-component="sync-all-calendars"]')
  await sync.click()
  const cards = page.locator('[data-component="event-card"]', { hasText: 'Remote recurring stale' })
  await expect(cards.first()).toBeVisible({ timeout: 15000 })
  await cards.nth(1).click()
  await edit(page)
  await select(page)
  await save(page)
  const scope = page.getByRole('button', { name: 'This event only' })
  await expect(scope).toBeVisible()
  expect((await page.request.put(resource, { data: ics(true) })).ok()).toBeTruthy()
  // The dialog blocks pointer interaction with the sync button. Trigger the
  // same UI action a scheduled refresh would take while the draft is open.
  await sync.evaluate((element: HTMLElement) => element.click())
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const data = JSON.parse((await window.readStored('calino-storage')) || '{}')
          return data.state?.events?.find(
            (event: { uid: string }) => event.uid === 'quick-edit-stale'
          )?.sequence
        }),
      { timeout: 15000 }
    )
    .toBe(1)
  await scope.click()
  await expect(page.locator('[data-component="tab-handover"]')).toBeVisible()
  const raw = await page.request.get(
    baseURL + '/mock-caldav/__test__/dump?prefix=' + encodeURIComponent(collection)
  )
  const stored = JSON.stringify(await raw.json())
  expect(stored).toContain('LOCATION:Original location')
  expect(stored).not.toContain('Test Street')
  expect(stored).not.toContain('RECURRENCE-ID')
  const places = await page.evaluate(
    () => JSON.parse(localStorage.getItem('calino-location-settings') || '{}').state?.places || []
  )
  expect(places).toEqual([])
})

test('matching history and online results remain distinguishable in full and quick editors', async ({
  page,
}) => {
  await clearState(page)
  const calls = await setup(page)
  const modal = page.getByRole('dialog')
  const card = (title: string) =>
    page.locator('[data-component="event-card"]', { hasText: title }).first()
  await page.keyboard.press('c')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  await modal.locator('[data-component="event-title-input"]').fill('History source')
  await modal.locator('[data-component="event-location-input"]').fill(address)
  await modal.locator('[data-component="modal-save"]').click()
  await card('History source').click()
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.keyboard.press('c')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  await modal.locator('[data-component="event-title-input"]').fill('Full online duplicate')
  await modal.locator('[data-component="event-location-input"]').fill('Test Street')
  const local = page.getByRole('option', { name: address, exact: true })
  const online = page.getByRole('option', { name: address + ', Online result', exact: true })
  await expect(local.locator('[data-component="location-query-match"]')).toHaveText('Test Street')
  await expect(online.locator('[data-component="location-query-match"]')).toHaveText('Test Street')
  const fullCredits = page.locator('[data-component="location-picker-attribution"]')
  const fullInfo = fullCredits.locator('summary')
  await fullInfo.click()
  await expect(fullCredits.getByRole('link', { name: 'Geoapify' })).toBeVisible()
  await expect(modal).toBeVisible()
  await fullInfo.click()
  await expect(fullCredits.getByRole('link')).toHaveCount(0)

  await online.click()
  await modal.locator('[data-component="modal-save"]').click()
  await card('Full online duplicate').click()
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.keyboard.press('c')
  await expect(modal.locator('[data-component="event-title-input"]')).toBeFocused()
  await modal.locator('[data-component="event-title-input"]').fill('Quick online duplicate')
  await modal.locator('[data-component="modal-save"]').click()
  await card('Quick online duplicate').click()
  await edit(page)
  await input(page).fill('Test Street')
  await expect(online).toBeVisible()
  await local.click()
  await save(page)
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toHaveCount(0)
  await edit(page)
  await input(page).fill('Test Street')
  await expect(online).toBeVisible()
  await online.click()
  await save(page)
  await expect(preview(page).getByRole('button', { name: 'Show map' })).toBeVisible()
  expect(calls.maps).toBe(0)
})
