import { test, expect, type Locator, type Page } from '@playwright/test'
import { clearState, seedContacts } from './fixtures/localstorage'

// #375. SteffeyDev's two-tab example inspired the live-update case. Exercise
// overlapping edits via the real forms, including the time before a refresh.
const grid = (page: Page) => page.locator('[data-component="calendar-grid"]').first()
const title = (page: Page) => page.locator('[data-component="event-title-input"]')
const prompt = (page: Page) => page.locator('[data-component="tab-handover"]')
const draft = (page: Page) => page.locator('[data-component="tab-draft"]')
const help = (notice: Locator) =>
  notice.getByRole('button', { name: 'How editing in multiple tabs works' })
const card = (page: Page, name: string) => grid(page).getByText(name, { exact: true }).first()

async function open(page: Page) {
  await page.goto('/month')
  await expect(grid(page)).toBeVisible()
}
async function create(page: Page, name: string) {
  await page.keyboard.press('c')
  await title(page).fill(name)
  await title(page).press('Enter')
}
async function edit(page: Page, name: string) {
  await card(page, name).click()
  await page
    .locator('[data-component="event-preview"]')
    .getByRole('button', { name: /Open event/i })
    .click()
}
test.beforeEach(async ({ page }) => {
  await clearState(page)
  await open(page)
})

test('both local events survive back-to-back edits from different tabs', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await open(other)
  await create(page, 'Dentist appointment')
  await create(other, 'Dinner with friends')
  await expect(card(page, 'Dinner with friends')).toBeVisible()
  await other.reload()
  for (const tab of [page, other]) {
    await expect(card(tab, 'Dentist appointment')).toBeVisible()
    await expect(card(tab, 'Dinner with friends')).toBeVisible()
  }
})

test('takeover keeps a new draft in its tab, including after the other tab closes', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await open(other)
  await page.keyboard.press('c')
  await title(page).fill('Dentist appointment')
  await other.keyboard.press('c')
  await expect(prompt(other)).toContainText('open draft')
  await expect(prompt(other)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  // Keep the three desktop actions on one row.
  const rows = await prompt(other)
    .locator('footer')
    .getByRole('button')
    .evaluateAll(
      (buttons) =>
        new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top))).size
    )
  expect(rows).toBe(1)
  await prompt(other).getByRole('button', { name: 'Highlight active tab' }).click()
  await expect(page).toHaveTitle(/^◆ Calino/)
  await prompt(other).getByRole('button', { name: 'Cancel' }).click()
  await expect(prompt(other)).toBeHidden()
  await expect(title(other)).toBeHidden()
  await other.keyboard.press('c')
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await expect(draft(page)).toBeVisible()
  expect(await draft(page).evaluate((banner) => banner.offsetHeight)).toBeLessThanOrEqual(44)
  await title(other).fill('Dinner with friends')
  await title(other).press('Enter')
  await expect(card(page, 'Dinner with friends')).toBeVisible()
  await other.close()
  await expect(draft(page)).toBeHidden()
  await expect(title(page)).toHaveValue('Dentist appointment')
  await title(page).press('Enter')
  await expect(card(page, 'Dentist appointment')).toBeVisible()
  await page.reload()
  await expect(card(page, 'Dentist appointment')).toBeVisible()
  await expect(card(page, 'Dinner with friends')).toBeVisible()
})

test('tab help explains the draft without changing which tab can edit', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await open(other)
  await page.keyboard.press('c')
  await title(page).fill('Morning appointment')
  // Open the prompt close to the bottom edge. Help must leave the actions in reach.
  await grid(other).locator('[data-date]').last().click()
  const notice = prompt(other)
  const why = help(notice)
  await expect(why).toHaveAttribute('aria-expanded', 'false')
  await why.click()
  await expect(why).toHaveAttribute('aria-expanded', 'true')
  await expect(notice.getByText(/Only one tab can edit.*Keep the other tab open/)).toBeVisible()
  const take = notice.getByRole('button', { name: 'Take over here' })
  await expect(take).toBeInViewport({ ratio: 1 })
  await expect(title(page)).toBeEditable()
  await why.press('Escape')
  await expect(why).toHaveAttribute('aria-expanded', 'false')
  await take.click()

  const paused = help(draft(page))
  await paused.press('Enter')
  await expect(draft(page).getByText(/Keep this tab open/)).toBeVisible()
  await expect(title(other)).toBeEditable()
  await paused.press('Escape')
  await expect(paused).toHaveAttribute('aria-expanded', 'false')
  await expect(title(page)).toHaveValue('Morning appointment')
})

test.describe('narrow touch screens', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true })

  test('handover controls fit and keep their touch targets', async ({ page, context }) => {
    const other = await context.newPage()
    await open(other)
    await page.keyboard.press('c')
    await title(page).fill('Morning appointment')
    await other.keyboard.press('c')
    async function checkControls(surface: Locator) {
      await expect(surface).toBeVisible()
      await help(surface).tap()
      await expect(help(surface)).toHaveAttribute('aria-expanded', 'true')
      expect(await surface.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      for (const button of await surface.getByRole('button').all()) {
        await expect(button).toBeInViewport({ ratio: 1 })
        expect(await button.evaluate((el) => el.offsetHeight)).toBeGreaterThanOrEqual(36)
      }
    }
    await checkControls(prompt(other))
    await prompt(other).getByRole('button', { name: 'Take over here' }).click()
    await checkControls(draft(page))
    await help(draft(page)).tap()
    await expect(help(draft(page))).toHaveAttribute('aria-expanded', 'false')
    await expect(title(page)).toHaveValue('Morning appointment')
  })
})

test('a takeover confirmation does not pause a different tab’s draft', async ({
  page,
  context,
}) => {
  const waiting = await context.newPage()
  const third = await context.newPage()
  await open(waiting)
  await open(third)
  await page.keyboard.press('c')
  await title(page).fill('First draft')
  await waiting.keyboard.press('c')
  await expect(prompt(waiting)).toContainText('open draft')
  await third.keyboard.press('c')
  await prompt(third).getByRole('button', { name: 'Take over here' }).click()
  await title(third).fill('Another draft')

  // Only consented to pausing the first tab. Check again with the new owner.
  await prompt(waiting).getByRole('button', { name: 'Take over here' }).click()
  await prompt(waiting).getByRole('button', { name: 'Highlight active tab' }).click()
  await expect(third).toHaveTitle(/^◆ Calino/)
  await expect(title(third)).toBeEditable()
  await expect(title(third)).toHaveValue('Another draft')
  await expect(draft(page)).toBeVisible()
})

test('a stale draft cannot restore the old title after a rename', async ({ page, context }) => {
  await create(page, 'Team meeting')
  const other = await context.newPage()
  await open(other)
  await edit(page, 'Team meeting')
  await page.locator('[data-component="event-location-input"]').fill('Room B')
  await edit(other, 'Team meeting')
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await title(other).fill('Budget review')
  await title(other).press('Enter')
  await expect(card(page, 'Budget review')).toBeVisible()
  await expect(draft(page)).toContainText('changed in another tab')
  await help(draft(page)).click()
  await expect(draft(page).getByText(/Saving it could undo the latest changes/)).toBeVisible()
  await expect(page.locator('[data-component="event-location-input"]')).toHaveValue('Room B')
  await expect(page.locator('[data-component="modal-save"]')).toBeDisabled()
  await other.reload()
  await expect(card(other, 'Budget review')).toBeVisible()
})

test('three tabs keep independent dates and resume an unchanged draft', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  const third = await context.newPage()
  await open(other)
  await open(third)
  const firstDay = await grid(third).locator('[data-date]').first().getAttribute('data-date')
  await third
    .locator('[data-component="header"]')
    .getByRole('button', { name: 'Next', exact: true })
    .click()
  await expect(grid(third).locator('[data-date]').first()).not.toHaveAttribute(
    'data-date',
    firstDay!
  )
  await page.keyboard.press('c')
  await title(page).fill('Morning appointment')
  await other.keyboard.press('c')
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await title(other).fill('Evening appointment')
  await title(other).press('Enter')
  await expect(card(page, 'Evening appointment')).toBeVisible()
  await draft(page).getByRole('button', { name: 'Resume editing' }).click()
  await expect(draft(page)).toBeHidden()
  await title(page).press('Enter')
  await expect(card(other, 'Morning appointment')).toBeVisible()
  await expect(grid(third).locator('[data-date]').first()).not.toHaveAttribute(
    'data-date',
    firstDay!
  )
  await third.locator('[data-component="today-button"]').click()
  await expect(card(third, 'Morning appointment')).toBeVisible()
  await expect(card(third, 'Evening appointment')).toBeVisible()
})

test('drag in a browsing tab transfers editing and persists the new day', async ({
  page,
  context,
}) => {
  await create(page, 'Planning session')
  const other = await context.newPage()
  await open(other)
  const item = card(other, 'Planning session')
  await expect(item).toBeVisible()
  const from = (await item.boundingBox())!
  const cells = grid(other).locator('[data-date]')
  const cell = cells.nth(12)
  const date = await cell.getAttribute('data-date')
  const dest = (await cell.getByText('Planning session').count()) ? cells.nth(13) : cell
  const destination = dest === cell ? date : await dest.getAttribute('data-date')
  const to = (await dest.boundingBox())!
  await other.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await other.mouse.down()
  await other.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 6, { steps: 4 })
  await other.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
  await other.mouse.up()
  const moved = page.locator('[data-date="' + destination + '"]').getByText('Planning session')
  await expect(moved).toBeVisible()
  await page.reload()
  await expect(moved).toBeVisible()
})

test('search and previews leave editing in the first tab', async ({ page, context }) => {
  await create(page, 'Copenhagen workshop')
  const other = await context.newPage()
  await open(other)
  await page.keyboard.press('c')
  await title(page).fill('Open draft')
  await other.keyboard.press('Control+k')
  const palette = other.locator('[data-component="command-palette"]')
  await palette.getByRole('combobox').fill('Copenhagen')
  await expect(palette.getByText('Copenhagen workshop').first()).toBeVisible()
  await other.keyboard.press('Escape')
  await expect(palette).toBeHidden()
  await card(other, 'Copenhagen workshop').click()
  await expect(other.locator('[data-component="event-preview"]')).toBeVisible()
  await expect(prompt(other)).toBeHidden()
  await expect(title(page)).toBeEditable()
  await title(page).press('Enter')
  await expect(card(other, 'Open draft')).toBeVisible()
})

test('a silent writer stays protected and the edit can be retried', async ({ page, context }) => {
  const other = await context.newPage()
  await other.addInitScript(() => {
    const send = BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message?.type === 'request' && !sessionStorage.getItem('reconnected')) return
      send.call(this, message)
    }
  })
  await open(other)
  await other.keyboard.press('c')
  await expect(prompt(other)).toContainText('did not respond')
  await expect(prompt(other).getByText('Take over here')).toHaveCount(0)
  await create(page, 'Still here')
  await expect(card(other, 'Still here')).toBeVisible()
  await other.evaluate(() => sessionStorage.setItem('reconnected', '1'))
  await prompt(other).getByRole('button', { name: 'Try again' }).click()
  await expect(title(other)).toBeEditable()
})

test('a contact photo survives a handover and reload in both tabs', async ({ page, context }) => {
  const photo = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  await seedContacts(
    page,
    [{ id: 'book', name: 'Friends' }],
    [{ id: 'p1', displayName: 'Ana Petrova', addressBookId: 'book', photo }]
  )
  await page.goto('/contacts')
  const avatar = (tab: Page) => tab.locator('img[src="' + photo + '"]').first()
  await expect(avatar(page)).toBeVisible()
  // The second load must get the photo from its separate IndexedDB table.
  await page.reload()
  await expect(avatar(page)).toBeVisible()
  const other = await context.newPage()
  await open(other)
  await create(other, 'Meet Ana')
  await other.goto('/contacts')
  await expect(avatar(other)).toBeVisible()
  await page.reload()
  await expect(avatar(page)).toBeVisible()
  await other.close()
  await page.reload()
  await expect(avatar(page)).toBeVisible()
})
