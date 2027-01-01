import { expect, type Page } from '@playwright/test'
import {
  collection,
  openPushSettings,
  openStreams,
  PROVIDER,
  seedPushAccount,
  setPush,
  test,
  type PushAccount,
} from './fixtures/push'
import { clearState } from './fixtures/localstorage'

/**
 * WebDAV Push in an open browser tab (#382). The desktop transport is covered by
 * desktop-push.spec.ts, and real servers by the isolated fixture described in
 * desktop/WEBDAV_PUSH.md.
 */
const panel = (page: Page) => page.locator('[data-component="push-settings"]')
const toggle = (page: Page, account: string) =>
  panel(page).getByRole('checkbox', { name: `Push updates for ${account}` })
const grid = (page: Page) => page.locator('[data-component="calendar-grid"]').first()
const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`

async function seed(page: Page): Promise<void> {
  await clearState(page)
  await seedPushAccount(page, 'a', 'Office', ['work', 'team'])
  await seedPushAccount(page, 'b', 'Private', ['home'])
}
async function enable(page: Page): Promise<void> {
  await openPushSettings(page)
  await panel(page).getByLabel('ntfy server').fill(PROVIDER)
  await setPush(page, 'Office', true)
  await expect(panel(page)).toContainText('On for 2 of 2 calendars.')
}
/** Loading a page syncs by itself. Wait for that before adding anything. */
async function loadCalendar(page: Page): Promise<void> {
  const settled = page.waitForResponse(
    (response) => response.request().method() === 'REPORT' && response.url().includes('push')
  )
  await page.goto('/month')
  await expect(grid(page)).toBeVisible()
  await settled
}
async function openCalendar(page: Page, streams: number): Promise<void> {
  await loadCalendar(page)
  await expect.poll(() => openStreams(page)).toBe(streams)
  // Let the remaining requests finish, so only push can explain a change.
  await page.waitForTimeout(2000)
}

test('is off until chosen, and keeps several accounts current across a reload', async ({
  page,
  server,
}) => {
  await seed(page)
  await server.install()
  await openPushSettings(page)
  await expect(toggle(page, 'Office')).not.toBeChecked()
  await expect(toggle(page, 'Office')).toBeDisabled()
  await expect(panel(page).getByLabel('ntfy server')).toHaveValue('')
  await expect(panel(page)).toContainText('an ntfy server that you choose and trust')
  await panel(page).getByLabel('ntfy server').fill('http://notify.invalid')
  await expect(toggle(page, 'Office')).toBeDisabled()
  expect(server.posts).toEqual([])

  await enable(page)
  await setPush(page, 'Private', true)
  await expect(panel(page)).toContainText('On for 1 of 1 calendars.')
  const registered = [collection('a', 'work'), collection('a', 'team'), collection('b', 'home')]
  expect([...server.posts].sort()).toEqual([...registered].sort())
  // Settings in localStorage are exported, synced and shared with other tabs.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('notify.invalid')

  await openCalendar(page, 2)
  const changes: [PushAccount, string][] = [
    ['a', 'team'],
    ['b', 'home'],
  ]
  for (const [account, calendar] of changes) {
    const title = unique(`Pushed ${calendar}`)
    await server.addEvent(account, calendar, title)
    await expect(grid(page).getByText(title)).toHaveCount(0)
    await server.notify(page, collection(account, calendar))
    await expect(grid(page).getByText(title).first()).toBeVisible()
  }
  // The stored keys and addresses were reused.
  expect(server.posts).toHaveLength(3)
})

test('reconnects and catches up on what it missed', async ({ page, server }) => {
  await seed(page)
  await server.install()
  await enable(page)
  await openCalendar(page, 1)
  const title = unique('Missed')
  await server.addEvent('a', 'work', title)
  await server.disconnect(page)
  await expect(grid(page).getByText(title).first()).toBeVisible()
  await expect.poll(() => openStreams(page)).toBe(1)
  expect(server.posts).toHaveLength(2)
})

test('turning it off removes the registrations, and says so if that fails', async ({
  page,
  server,
}) => {
  await seed(page)
  await server.install()
  await enable(page)
  await setPush(page, 'Private', true)
  await expect(panel(page)).toContainText('On for 1 of 1 calendars.')
  await setPush(page, 'Private', false)
  await expect(panel(page)).not.toContainText('On for 1 of 1 calendars.')
  await expect.poll(() => server.registrations.size).toBe(2)
  expect(await openStreams(page)).toBe(1)

  server.refuseRemoval = true
  await setPush(page, 'Office', false)
  const cleanup = page.locator('[data-component="push-cleanup"]')
  await expect(cleanup).toContainText('Office: 2 registrations not removed from the server.')
  expect(await openStreams(page)).toBe(0)
  await page.reload()
  await expect(toggle(page, 'Office')).not.toBeChecked()
  await expect(cleanup).toContainText('Office: 2 registrations')
  server.refuseRemoval = false
  await cleanup.getByRole('button', { name: 'Try again' }).click()
  await expect(cleanup).toHaveCount(0)
  expect(server.registrations.size).toBe(0)
})

test('"Try again" also removes a deselected calendar of an account that stays on', async ({
  page,
  server,
}) => {
  await seed(page)
  await server.install()
  await enable(page)
  server.refuseRemoval = true
  await page.evaluate(
    (work) => {
      const accounts = JSON.parse(localStorage.getItem('calino_caldav_accounts')!)
      const office = accounts.find(({ id }: { id: string }) => id === 'push-a')
      office.collections = { calendars: [work] }
      localStorage.setItem('calino_caldav_accounts', JSON.stringify(accounts))
    },
    collection('a', 'work')
  )
  await page.reload()
  await expect(panel(page)).toContainText('On for 1 of 1 calendars.')
  const cleanup = page.locator('[data-component="push-cleanup"]')
  await expect(cleanup).toContainText('Office: 1 registration')
  expect(server.registrations.size).toBe(2)

  server.refuseRemoval = false
  await cleanup.getByRole('button', { name: 'Try again' }).click()
  await expect(cleanup).toHaveCount(0)
  expect([...server.registrations.values()].map(({ url }) => url)).toEqual([
    collection('a', 'work'),
  ])
  await expect(panel(page)).toContainText('On for 1 of 1 calendars.')
  expect(server.posts).toHaveLength(2)
})

test('registers anew after a removal whose answer was lost', async ({ page, server }) => {
  await page.clock.install()
  await seed(page)
  await server.install()
  await enable(page)
  const before = [...server.registrations.keys()]
  server.loseRemoval = true
  await setPush(page, 'Office', false)
  await expect(page.locator('[data-component="push-cleanup"]')).toContainText(
    'Office: 2 registrations not removed from the server.'
  )
  expect(server.registrations.size).toBe(0)

  // The old addresses look usable here, but the server no longer has them.
  server.loseRemoval = false
  await setPush(page, 'Office', true)
  await expect(panel(page)).toContainText('waits for it to expire')
  expect(server.posts).toHaveLength(2)
  await page.clock.fastForward(63 * 60_000)
  await expect(panel(page)).toContainText('On for 2 of 2 calendars.')
  await expect(page.locator('[data-component="push-cleanup"]')).toHaveCount(0)
  expect(server.registrations.size).toBe(2)
  expect(server.posts).toHaveLength(4)
  for (const location of before) expect(server.registrations.has(location)).toBe(false)
  await openCalendar(page, 1)
  const title = unique('After a lost answer')
  await server.addEvent('a', 'work', title)
  await server.notify(page, collection('a', 'work'))
  await expect(grid(page).getByText(title).first()).toBeVisible()
})

test('moves to the tab that edits, without registering again', async ({
  page,
  context,
  server,
}) => {
  await seed(page)
  await server.install()
  await enable(page)
  await page.goto('/month')
  await expect.poll(() => openStreams(page)).toBe(1)
  const other = await context.newPage()
  await other.goto('/month')
  await expect(grid(other)).toBeVisible()
  expect(await openStreams(other)).toBe(0)
  await other.keyboard.press('c')
  await expect(other.locator('[data-component="event-title-input"]')).toBeVisible()
  await expect.poll(() => openStreams(other)).toBe(1)
  await expect.poll(() => openStreams(page)).toBe(0)
  expect(server.posts).toHaveLength(2)
  expect(server.registrations.size).toBe(2)
})

test('explains a provider that the browser may not use', async ({ page, server }) => {
  await seed(page)
  await server.install({ providerBlocked: true })
  await openPushSettings(page)
  await panel(page).getByLabel('ntfy server').fill(PROVIDER)
  await setPush(page, 'Office', true)
  await expect(panel(page)).toContainText('does not allow requests from the browser')
  expect(server.posts).toEqual([])
})

test('an open tab refreshes on a schedule without push, unless that is off', async ({
  page,
  server,
}) => {
  await page.clock.install()
  await seed(page)
  await server.install()
  await page.goto('/settings?tab=caldav')
  const interval = page.getByLabel('Automatic sync')
  await expect(interval).toHaveValue('5')
  await loadCalendar(page)
  await page.clock.runFor(10_000)
  await page.waitForTimeout(1500)
  const title = unique('Scheduled')
  await server.addEvent('a', 'work', title)
  await page.clock.runFor(60_000)
  await expect(grid(page).getByText(title)).toHaveCount(0)
  await page.clock.runFor(4 * 60_000)
  // A refresh that is due during another sync waits for the next check.
  await expect(async () => {
    await page.clock.runFor(30_000)
    await expect(grid(page).getByText(title).first()).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 20_000 })

  await page.goto('/settings?tab=caldav')
  await interval.selectOption('0')
  await loadCalendar(page)
  await page.clock.runFor(10_000)
  await page.waitForTimeout(1500)
  const late = unique('Not refreshed')
  await server.addEvent('a', 'work', late)
  await page.clock.runFor(20 * 60_000)
  await expect(grid(page).getByText(late)).toHaveCount(0)
})
