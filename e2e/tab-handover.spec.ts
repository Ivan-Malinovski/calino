import { readFile } from 'node:fs/promises'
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
const form = (page: Page) => page.locator('[data-component="modal-card"]')
const upload = (page: Page) => form(page).locator('input[type="file"][multiple]')
async function details(page: Page) {
  const toggle = form(page).locator('[data-component="event-advanced-toggle"]')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
}
async function attach(page: Page, name: string) {
  await details(page)
  await upload(page).setInputFiles({ name, buffer: Buffer.from(name), mimeType: 'text/plain' })
  await expect(form(page).getByText(name, { exact: true })).toBeVisible()
}
async function save(page: Page) {
  await form(page).locator('[data-component="modal-save"]').click()
  await expect(title(page)).toBeHidden()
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

for (const existing of [false, true]) {
  test(`an unrelated save preserves files on a paused ${existing ? 'existing' : 'new'} event`, async ({
    page,
    context,
  }) => {
    await page.keyboard.press('c')
    await title(page).fill('Workshop')
    if (existing) {
      await attach(page, 'Agenda.txt')
      await save(page)
      await edit(page, 'Workshop')
    }
    await attach(page, 'Notes.txt')
    const other = await context.newPage()
    await open(other)
    await other.keyboard.press('c')
    await prompt(other).getByRole('button', { name: 'Take over here' }).click()
    await title(other).fill('Unrelated appointment')
    await save(other)
    await expect(card(page, 'Unrelated appointment')).toBeVisible()
    await draft(page).getByRole('button', { name: 'Resume editing' }).click()
    await expect(draft(page)).toBeHidden()
    await expect(form(page).getByText('Notes.txt')).toBeVisible()
    await save(page)
    await edit(other, 'Workshop')
    await details(other)
    await expect(form(other).getByText('Notes.txt')).toBeVisible()
    if (existing) await expect(form(other).getByText('Agenda.txt')).toBeVisible()
  })
}

test('a slow attachment read cannot erase an existing file after handover', async ({
  page,
  context,
}) => {
  await page.keyboard.press('c')
  await title(page).fill('Workshop')
  await attach(page, 'Agenda.txt')
  await save(page)
  const other = await context.newPage()
  await open(other)
  // Hold a transaction open until the edit form in the second tab is visible.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('calino-attachments')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('attachments', 'readwrite')
          const store = tx.objectStore('attachments')
          let hold = true
          window.addEventListener(
            'release-files',
            () => {
              hold = false
            },
            { once: true }
          )
          const keepAlive = () => {
            if (hold) store.count().onsuccess = keepAlive
          }
          keepAlive()
          tx.oncomplete = () => db.close()
          resolve()
        }
      })
  )
  try {
    await edit(other, 'Workshop')
    await details(other)
    await expect(form(other).getByText('Agenda.txt')).toBeVisible()
    await expect(form(other).locator('[data-component="modal-save"]')).toBeDisabled()
    await expect(upload(other)).toHaveCount(0)
    await title(other).press('Enter')
    await expect(title(other)).toBeVisible()
  } finally {
    await page.evaluate(() => {
      window.dispatchEvent(new Event('release-files'))
    })
  }
  await attach(other, 'Notes.txt')
  await save(other)
  await edit(page, 'Workshop')
  await details(page)
  await expect(form(page).locator('[data-component="modal-save"]')).toBeEnabled()
  for (const name of ['Agenda.txt', 'Notes.txt']) {
    const download = page.waitForEvent('download')
    await form(page).getByRole('button', { name, exact: true }).click()
    expect(await readFile(await (await download).path(), 'utf8')).toBe(name)
  }
})

test('replacing one file still prompts before discarding the draft', async ({ page, context }) => {
  await page.keyboard.press('c')
  await title(page).fill('Workshop')
  await attach(page, 'Agenda.txt')
  await save(page)
  const other = await context.newPage()
  await open(other)
  await edit(other, 'Workshop')
  await details(other)
  other.once('dialog', (dialog) => dialog.accept())
  await form(other).getByRole('button', { name: 'Remove Agenda.txt' }).click()
  await attach(other, 'Notes.txt')
  await other.keyboard.press('Escape')
  const prompt = other.locator('[data-component="unsaved-changes-dialog"]')
  await prompt.getByRole('button', { name: 'Discard changes and close' }).click()
  await expect(form(other)).toBeHidden()
  await edit(page, 'Workshop')
  await details(page)
  await expect(form(page).getByText('Agenda.txt')).toBeVisible()
  await expect(form(page).getByText('Notes.txt')).toHaveCount(0)
})

test('a stale draft cannot change another tab’s saved attachments', async ({ page, context }) => {
  await page.keyboard.press('c')
  await title(page).fill('Workshop')
  await attach(page, 'Agenda.txt')
  await save(page)
  await edit(page, 'Workshop')
  await attach(page, 'Private draft.txt')
  const other = await context.newPage()
  await open(other)
  await edit(other, 'Workshop')
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await attach(other, 'Minutes.txt')
  await expect(form(other).getByText('Private draft.txt')).toHaveCount(0)
  await save(other)
  await expect(draft(page)).toContainText('changed in another tab')
  await expect(upload(page)).toHaveCount(0)
  await expect(form(page).getByRole('button', { name: /Remove.*Agenda.txt/ })).toHaveCount(0)
  await expect(form(page).getByText('Private draft.txt')).toBeVisible()
  await other.close()
  await expect(form(page).locator('[data-component="modal-save"]')).toBeDisabled()
  await page.reload()
  await edit(page, 'Workshop')
  await details(page)
  await expect(form(page).getByText('Minutes.txt')).toBeVisible()
  await expect(form(page).getByText('Private draft.txt')).toHaveCount(0)
})

test('canceling takeover leaves the task preview unchecked', async ({ page, context }) => {
  await page.keyboard.press('k')
  await title(page).fill('Review ticket')
  await save(page)
  const other = await context.newPage()
  await open(other)
  await page.keyboard.press('c')
  await title(page).fill('Open draft')
  await card(other, 'Review ticket').click()
  const check = other.locator('[data-component="task-preview-completion"] input')
  await check.click()
  await prompt(other).getByRole('button', { name: 'Cancel' }).click()
  await expect(prompt(other)).toBeHidden()
  await expect(check).not.toBeChecked()
  await check.click()
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await expect(check).toBeChecked()
})

test('calendar filters survive another tab saving and a handover', async ({ page, context }) => {
  await create(page, 'Visible appointment')
  const other = await context.newPage()
  await open(other)
  await expect(card(other, 'Visible appointment')).toBeVisible()
  await other.locator('[data-component="calendar-section-toggle"]').click()
  const toggle = other.locator('[data-component="calendar-visibility-toggle"]').first()
  await toggle.uncheck()
  await expect(card(other, 'Visible appointment')).toBeHidden()
  await create(page, 'Edit from the other tab')
  await expect(card(page, 'Edit from the other tab')).toBeVisible()
  await toggle.blur()
  // Opening a form waits for the latest saved data under the writer lock.
  await other.keyboard.press('c')
  await expect(title(other)).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await other.keyboard.press('Escape')
  await toggle.check()
  await expect(card(other, 'Edit from the other tab')).toBeVisible()
})

test('a calendar color change requests editing when the picker outlives a handover', async ({
  page,
  context,
}) => {
  const other = await context.newPage()
  await open(other)
  await page.locator('[data-component="calendar-section-toggle"]').click()
  const dot = page.locator('[data-component="calendar-color-dot"]').first()
  await dot.click()
  const preset = page.locator('[data-component="calendar-color-picker"] button').nth(2)
  const color = await preset.evaluate((button) => getComputedStyle(button).backgroundColor)
  await other.keyboard.press('c')
  await title(other).fill('Open draft')
  await preset.click()
  await expect(prompt(page)).toContainText('open draft')
  await expect(dot).not.toHaveCSS('background-color', color)
  await prompt(page).getByRole('button', { name: 'Take over here' }).click()
  await expect(dot).toHaveCSS('background-color', color)
  // The other tab used to restore its old color when it saved its draft.
  await draft(other).getByRole('button', { name: 'Resume editing' }).click()
  await expect(draft(other)).toBeHidden()
  await save(other)
  await expect(card(page, 'Open draft')).toBeVisible()
  await expect(dot).toHaveCSS('background-color', color)
  await page.reload()
  await page.locator('[data-component="calendar-section-toggle"]').click()
  await expect(dot).toHaveCSS('background-color', color)
})

test('an idle preview follows another tab’s edits', async ({ page, context }) => {
  await create(page, 'Workshop')
  const other = await context.newPage()
  await open(other)
  await card(other, 'Workshop').click()
  const preview = other.locator('[data-component="event-preview"]')
  await expect(preview.getByText('Workshop', { exact: true })).toBeVisible()
  await edit(page, 'Workshop')
  await title(page).fill('New workshop')
  await save(page)
  await expect(preview.getByText('New workshop', { exact: true })).toBeVisible()
  await expect(preview.getByText('Workshop', { exact: true })).toHaveCount(0)
})

test('preview edits survive switching fields and block takeover after blur', async ({
  page,
  context,
}) => {
  await create(page, 'Workshop')
  const other = await context.newPage()
  await open(other)
  await card(page, 'Workshop').click()
  const preview = page.locator('[data-component="event-preview"]')
  await preview.getByText('Workshop', { exact: true }).click()
  await preview.getByRole('textbox').fill('Revised workshop')
  await preview.getByRole('textbox').blur()
  await other.keyboard.press('c')
  await expect(prompt(other)).toContainText('Finish the action')
  await prompt(other).getByRole('button', { name: 'Cancel' }).click()
  await preview.getByText('+ Add description').click()
  await preview.locator('textarea').fill('Bring notes')
  // Save with the textarea still focused. Blur must not move the button away.
  await preview.getByRole('button', { name: 'Save changes' }).click()
  await expect(card(other, 'Revised workshop')).toBeVisible()
  await card(other, 'Revised workshop').click()
  await expect(other.locator('[data-component="event-preview"]')).toContainText('Bring notes')
})

test('the event menu opens the requested event after takeover', async ({ page, context }) => {
  await create(page, 'Workshop')
  const other = await context.newPage()
  await open(other)
  await page.keyboard.press('c')
  await title(page).fill('Open draft')
  await card(other, 'Workshop').click({ button: 'right' })
  await other.getByRole('button', { name: 'Edit', exact: true }).click()
  // Clicking help first gives an outside-click handler time to dismiss the menu.
  await help(prompt(other)).click()
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await expect(title(other)).toHaveValue('Workshop')
  await expect(draft(page)).toBeVisible()
})

test('the event menu refuses an outdated delete after takeover', async ({ page, context }) => {
  await create(page, 'Workshop')
  const other = await context.newPage()
  await open(other)
  await edit(page, 'Workshop')
  await title(page).fill('New workshop')
  await card(other, 'Workshop').click({ button: 'right' })
  await other.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(prompt(other)).toContainText('open draft')
  await save(page)
  await expect(card(other, 'New workshop')).toBeVisible()
  await prompt(other).getByRole('button', { name: 'Take over here' }).click()
  await expect(prompt(other)).toContainText('changed in another tab')
  await other.reload()
  await expect(card(other, 'New workshop')).toBeVisible()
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
