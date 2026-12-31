import { test, expect, type Page } from '@playwright/test'
import { clearState, seedAccount, seedStoreCalendars } from './fixtures/localstorage'

const rolling = 'Rolling completion for mobile sync'

async function openSettings(page: Page, calendar: string) {
  const section = page.locator('[data-component="calendar-section-toggle"]')
  if ((await section.getAttribute('aria-expanded')) === 'false') await section.click()
  const row = page.locator('[data-component="sidebar-calendar"]').filter({ hasText: calendar })
  await row.click({ button: 'right' })
  // The header also has a Settings button.
  const menu = page.locator('[data-component="export-calendar-ics"]').locator('..')
  await menu.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /Settings/ })
  await expect(dialog).toBeVisible()
  return dialog
}

test.beforeEach(async ({ page }) => {
  await clearState(page)
  // Only the account association is needed for the connected calendar menu.
  await seedStoreCalendars(page, [
    { id: 'work', name: 'Work', accountId: 'mock' },
    { id: 'home', name: 'Home', accountId: 'mock' },
  ])
})

for (const theme of ['light', 'dark'] as const) {
  test(`calendar Settings opens a centered, keyboard-accessible dialog in ${theme} mode`, async ({
    page,
  }) => {
    const mobile = theme === 'dark'
    if (mobile) await page.setViewportSize({ width: 360, height: 640 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto('/month')
    if (mobile) await page.getByRole('button', { name: 'Toggle menu' }).click()
    const dialog = await openSettings(page, 'Work')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

    // The dialog must be its own opaque panel inside the full-screen scrim.
    await expect(dialog).toHaveCSS('transform', 'none')
    const panel = await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return {
        left: rect.left,
        right: innerWidth - rect.right,
        top: rect.top,
        bottom: innerHeight - rect.bottom,
        padding: parseFloat(style.paddingLeft),
        background: style.backgroundColor,
        overflow: element.scrollWidth - element.clientWidth,
      }
    })
    expect(panel.left).toBeGreaterThanOrEqual(12)
    expect(panel.top).toBeGreaterThanOrEqual(12)
    expect(panel.left).toBeCloseTo(panel.right, 0)
    expect(panel.top).toBeCloseTo(panel.bottom, 0)
    expect(panel.padding).toBeGreaterThanOrEqual(12)
    expect(panel.background).toMatch(/^rgb\(/)
    expect(panel.overflow).toBe(0)
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog).toHaveAccessibleName(/Work/)
    await expect(dialog.getByText(rolling, { exact: true })).toHaveCount(1)
    const checkbox = dialog.getByRole('checkbox', { name: rolling })
    await expect(checkbox).toHaveAccessibleDescription(/Move a recurring task/)
    await expect(dialog.getByRole('link', { name: 'Learn more' })).toBeVisible()

    const close = dialog.getByRole('button', { name: 'Close' })
    const done = dialog.getByRole('button', { name: 'Done' })
    const footerButton = (await done.boundingBox())!
    expect(footerButton.y).toBeGreaterThan((await checkbox.boundingBox())!.y)
    expect(footerButton.height).toBeGreaterThanOrEqual(30)
    await expect(close).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(done).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(checkbox).toBeFocused()
    await expect(checkbox).not.toHaveCSS('outline-style', 'none')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('checkbox', { name: 'Show Work' })).toBeFocused()

    await openSettings(page, 'Work')
    await page.mouse.click(5, 5)
    await expect(dialog).toBeHidden()
  })
}

test('calendar removal closes Settings and lets another tab sync the calendar back', async ({
  page,
  context,
  baseURL,
}) => {
  const serverUrl = `${baseURL}/mock-caldav-b/dav/`
  const home = `${serverUrl}calendars/userb/`
  await seedAccount(page, {
    id: 'mock',
    name: 'Mock CalDAV B',
    serverUrl,
    username: 'userb',
    password: 'pass',
    calendars: [{ id: `${home}personal/`, name: 'Personal', path: 'calendars/userb/personal/' }],
  })

  // Hold this tab's discovery until Settings is open. Only Organizer B remains.
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(home, async (route) => {
    await gate
    await route.fulfill({
      status: 207,
      contentType: 'application/xml',
      body: `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
        <d:response><d:href>${home}organizer/</d:href><d:propstat><d:prop>
          <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
          <d:displayname>Organizer B</d:displayname>
          <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
        </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      </d:multistatus>`,
    })
  })

  await page.goto('/month')
  const dialog = await openSettings(page, 'Personal')
  const sidebar = page.locator('[data-component="sidebar"]')
  const personal = sidebar.getByRole('checkbox', { name: 'Show Personal', exact: true })
  await expect(dialog).toHaveAccessibleName(/Personal/)
  await expect(sidebar).toHaveAttribute('data-tab-busy', 'true')
  release()
  await expect(dialog).toBeHidden()
  await expect(personal).toHaveCount(0)
  await expect(sidebar).toHaveAttribute('data-tab-busy', 'false')

  // The second tab gets the full mock listing, including Personal with its original ID.
  const other = await context.newPage()
  await other.goto('/month')
  await other.locator('[data-component="sync-all-calendars"]').click()
  await page.bringToFront()
  await expect(personal).toBeVisible()
  await expect(dialog).toBeHidden()
})

test('rolling completion persists for just the selected calendar', async ({ page }) => {
  await page.goto('/month')
  const work = await openSettings(page, 'Work')
  const checkbox = work.getByRole('checkbox', { name: rolling })
  await expect(checkbox).not.toBeChecked()
  await checkbox.check()
  await work.getByRole('button', { name: 'Done' }).click()
  await expect(work).toBeHidden()

  const home = await openSettings(page, 'Home')
  await expect(home.getByRole('checkbox', { name: rolling })).not.toBeChecked()
  await home.getByRole('button', { name: 'Close' }).click()
  await page.reload()
  const reopened = await openSettings(page, 'Work')
  const saved = reopened.getByRole('checkbox', { name: rolling })
  await expect(saved).toBeChecked()
  await saved.press('Space')
  await expect(saved).not.toBeChecked()
})

test('Settings search directs rolling completion to the calendar menu, not Tasks', async ({
  page,
}) => {
  await page.goto('/month')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const search = page.getByRole('combobox', { name: 'Search settings' })
  await search.fill('rolling')
  const results = page.getByLabel('Settings search results')
  await expect(results).toContainText(rolling)
  await expect(results.getByRole('option')).toHaveCount(0)
  await expect(results).toContainText(/sidebar.*right-click.*calendar.*Settings/i)
  await search.press('Enter')
  await expect(page.locator('[data-component="tasks-settings"]')).toHaveCount(0)
  await search.fill('DAVx')
  await expect(results).toContainText(rolling)
  await expect(results.getByRole('option')).toHaveCount(0)
  await search.press('Escape')
  await expect(results).toBeHidden()
})
