import { test, expect } from '@playwright/test'
import { clearState, seedAccount } from './fixtures/localstorage'

test.beforeEach(async ({ page }) => clearState(page))

test('account discovery can exclude calendars before first download', async ({ page, baseURL }) => {
  const downloads: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'REPORT' && req.url().includes('/mock-caldav/')) downloads.push(req.url())
  })
  await page.goto('/settings')
  await page.getByRole('button', { name: /^Sync$/ }).click()
  await page.getByText('Add calendar account').click()
  const dialog = page.getByRole('dialog', { name: /add caldav account/i })
  await dialog.getByLabel('Server URL').fill(`${baseURL}/mock-caldav/`)
  await dialog.getByLabel('Username').fill('user')
  await dialog.getByLabel('Password').fill('pass')
  await dialog.getByLabel(/display name/i).fill('Selective')
  const picker = dialog.locator('[data-component="sync-picker"]')
  await expect(picker).toBeHidden()
  await dialog.getByRole('button', { name: /Connection settings/ }).click()
  let resume!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  await page.route(
    '**/mock-caldav/**',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 }
  )
  await picker.getByRole('button', { name: 'Choose what to sync' }).click()
  try {
    await expect(picker.getByRole('status')).toContainText('Checking connection')
    await expect(dialog.locator('[data-component="modal-save"]')).toBeDisabled()
  } finally {
    resume()
  }
  const group = dialog.getByRole('group', { name: 'Calendars' })
  await group.getByLabel('All, including new ones').uncheck({ timeout: 8000 })
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 12000 })
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('calino_caldav_accounts') ?? '[]')[0].collections.calendars
    )
  ).toEqual([])
  expect(downloads).toEqual([])

  const deletes: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'DELETE') deletes.push(req.url())
  })
  for (const enabled of [true, false, true]) {
    await page.reload()
    await page.getByRole('button', { name: /^Sync$/ }).click()
    await page.locator('[data-action="edit-account"]').first().click()
    const edit = page.getByRole('dialog', { name: /edit caldav account/i })
    await edit.getByRole('button', { name: /Connection settings/ }).click()
    await edit.getByText('Choose what to sync').click()
    const all = edit.getByRole('group', { name: 'Calendars' }).getByLabel('All, including new ones')
    await expect(all).toBeChecked({ checked: !enabled })
    await all.setChecked(enabled)
    downloads.length = 0
    await edit.locator('[data-component="modal-save"]').click()
    await expect(edit).toBeHidden({ timeout: 12000 })
    const cached = await page.evaluate(
      () => JSON.parse(localStorage.getItem('calino_caldav_calendars') ?? '[]').length
    )
    expect(cached > 0).toBe(enabled)
    expect(downloads.length > 0).toBe(enabled)
    expect(deletes).toEqual([])
  }
})

async function desktopBridge(page: import('@playwright/test').Page, cold = false) {
  await page.context().addInitScript((cold) => {
    const channel = new BroadcastChannel('test-desktop')
    const relay = ({ type, detail }: { type: string; detail: unknown }) =>
      window.dispatchEvent(new CustomEvent(type, { detail }))
    channel.onmessage = (e) => relay(e.data)
    Object.assign(window, {
      __TAURI__: {
        core: {
          invoke: async (cmd: string, args: { message?: unknown }) => {
            if (cmd === 'mini_active') return cold
            if (cmd === 'plugin:window|is_decorated') return false
            if (cmd === 'plugin:window|is_maximized')
              return sessionStorage.getItem('test-maximized') === 'yes'
            if (cmd.startsWith('plugin:window|')) {
              sessionStorage.setItem('test-window-action', cmd)
              if (cmd === 'plugin:window|toggle_maximize') {
                const maximized = sessionStorage.getItem('test-maximized') === 'yes'
                sessionStorage.setItem('test-maximized', maximized ? 'no' : 'yes')
                window.dispatchEvent(new Event('resize'))
              }
              return
            }
            if (cmd === 'startup_mode') return localStorage.getItem('test-startup') ?? 'off'
            if (cmd === 'set_startup_mode') {
              if (localStorage.getItem('test-failure')) throw new Error('Access denied')
              const { mode } = args as { mode: string }
              localStorage.setItem('test-startup', mode)
              return mode
            }
            if (cmd === 'set_window_effects') {
              sessionStorage.setItem('test-material', JSON.stringify(args))
              return localStorage.getItem('test-support') ?? 'windows'
            }
            if (cmd === 'shortcut_backend') return 'native'
            if (cmd === 'mini_corner') return localStorage.getItem('test-corner') ?? 'bottom-right'
            if (cmd === 'set_mini_corner')
              localStorage.setItem('test-corner', (args as { corner: string }).corner)
            if (cmd === 'mini_message')
              channel.postMessage({ type: 'calino-message', detail: args.message })
            if (cmd === 'exit_mini') {
              const event = { type: 'calino-mini', detail: false }
              relay(event)
              channel.postMessage(event)
            }
            if (cmd === 'set_shortcut')
              sessionStorage.setItem('test-shortcut', JSON.stringify(args))
          },
        },
      },
    })
  }, cold)
  const popup = await page.context().newPage()
  await popup.setViewportSize({ width: 400, height: 620 })
  await popup.goto('/mini.html')
  return popup
}

test('desktop title bar integrates with the calendar and the system window state', async ({
  page,
}) => {
  const popup = await desktopBridge(page)
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.goto('/month')
  const bar = page.locator('[data-component="title-bar"]')
  const header = page.locator('[data-component="header"]')
  const settings = header.getByRole('button', { name: 'Settings', exact: true })
  await expect(header).toHaveAttribute('data-window-drag', 'true')
  await expect(popup.locator('[data-component="title-bar"]')).toHaveCount(0)
  await expect(settings).toBeVisible()
  await expect(bar.getByRole('button')).toHaveCount(3)
  // The compact icons and hover highlights keep a larger clickable area.
  for (const button of await bar.getByRole('button').all()) {
    const target = (await button.boundingBox())!
    const icon = (await button.locator('svg').boundingBox())!
    expect(target.width).toBeGreaterThanOrEqual(36)
    expect(target.height).toBeGreaterThanOrEqual(32)
    expect(icon.width).toBeLessThanOrEqual(16)
  }
  const action = () => page.evaluate(() => sessionStorage.getItem('test-window-action'))
  const maximize = bar.getByRole('button', { name: 'Maximize' })
  const restore = bar.getByRole('button', { name: 'Restore' })
  await page.mouse.move(400, 12)
  await page.mouse.down()
  await page.mouse.move(425, 12)
  await page.mouse.up()
  expect(await action()).toBe('plugin:window|start_dragging')
  await header.dblclick({ position: { x: 400, y: 12 } })
  await expect(restore).toBeVisible()
  await restore.click()
  await maximize.click()
  await expect(restore).toBeVisible()
  await restore.click()
  await expect(maximize).toBeVisible()
  await page.evaluate(() => {
    sessionStorage.setItem('test-maximized', 'yes')
    window.dispatchEvent(new Event('resize'))
  })
  await expect(restore).toBeVisible()
  await bar.getByRole('button', { name: 'Minimize' }).click({ position: { x: 2, y: 4 } })
  expect(await action()).toBe('plugin:window|minimize')
  await settings.click()
  await expect(page.locator('[data-component="settings-page"]')).toBeVisible()
  await expect(bar.getByText('Calino')).toBeVisible()
  await bar.getByRole('button', { name: 'Close to system tray' }).click()
  expect(await action()).toBe('plugin:window|close')
})

test('desktop title bar works before the calendar acquires the storage lock', async ({ page }) => {
  await desktopBridge(page)
  await page.goto('/month')
  await expect(page.locator('[data-component="header"]')).toBeVisible()
  const waiting = await page.context().newPage()
  await waiting.goto('/month')
  await expect(waiting.locator('[data-component="tab-notice"]')).toBeVisible()
  const bar = waiting.locator('[data-component="title-bar"]')
  await bar.getByRole('button', { name: 'Minimize' }).click()
  expect(await waiting.evaluate(() => sessionStorage.getItem('test-window-action'))).toBe(
    'plugin:window|minimize'
  )
  await page.close()
  await expect(waiting.locator('[data-component="header"]')).toBeVisible()
  await expect(bar).toHaveCount(1)
  await expect(bar.getByRole('button', { name: 'Maximize' })).toBeVisible()
})

test('desktop title bar clears the header and leaves the calendar in reach at narrow widths', async ({
  page,
}) => {
  await desktopBridge(page)
  await page.goto('/month')
  const bar = page.locator('[data-component="title-bar"]')
  const header = page.locator('[data-component="header"]')
  await expect(header).toBeVisible()
  for (const width of [1440, 1280, 1024, 951, 950, 768, 380]) {
    await page.setViewportSize({ width, height: 710 })
    await expect(bar.getByText('Calino')).toBeVisible({ visible: width <= 950 })
    await expect
      .poll(async () => {
        const frame = await bar.boundingBox()
        const row = await header.boundingBox()
        if (!frame || !row || frame.x + frame.width > width) return false
        if (width <= 950) return row.y >= frame.y + frame.height
        const settings = await header
          .getByRole('button', { name: 'Settings', exact: true })
          .boundingBox()
        return row.y === 0 && !!settings && settings.x + settings.width <= frame.x
      })
      .toBe(true)
    await expect(page.locator('[data-component="calendar-grid"]').first()).toBeInViewport()
  }
  await page.keyboard.press('c')
  const editor = page.locator('[data-component="modal-card"]')
  await expect(editor).toBeVisible()
  await editor.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(editor).toBeHidden()
  expect(await page.evaluate(() => sessionStorage.getItem('test-window-action'))).toBeNull()
})

for (const platform of ['web', 'desktop'] as const) {
  // The web header can use the space occupied by native window controls.
  const extraSpace = platform === 'web' ? 118 : 0

  test(`${platform} week header keeps day and week navigation in the compact layout`, async ({
    page,
  }) => {
    if (platform === 'desktop') await desktopBridge(page)
    await page.clock.setFixedTime(new Date(2026, 11, 31, 12))
    await page.addInitScript(() => {
      const settings = JSON.parse(localStorage.getItem('calino-settings') ?? '{"state":{}}')
      Object.assign(settings.state, { firstDayOfWeek: 1, sidebarWidth: 305, todayEnabled: true })
      localStorage.setItem('calino-settings', JSON.stringify(settings))
    })
    await page.setViewportSize({ width: 1280 - extraSpace, height: 840 })
    await page.goto('/week')
    const header = page.locator('[data-component="header"]')
    await expect(header).toBeVisible({ timeout: 20_000 })
    const title = header.locator('h1')
    const nextDay = header.locator('[data-component="week-title-next"]')
    const previousDay = header.locator('[data-component="week-title-previous"]')
    const trigger = header.locator('[data-component="view-dropdown-trigger"]')
    const tabs = header.locator('[data-component="view-switcher"]')
    const today = header.locator('[data-component="today-button"]')
    if (platform === 'web') {
      await expect(page.locator('[data-component="title-bar"]')).toHaveCount(0)
      await expect(header).not.toHaveAttribute('data-window-drag')
    }
    await expect(title).toHaveText('Dec 28 – Jan 3')
    await expect(today).toHaveCSS('height', '32px')
    await expect(today).toHaveCSS('border-left-width', '1px')
    await expect(today).toHaveCSS('border-right-width', '1px')
    await expect(today).toHaveCSS('border-top-width', '0px')
    await expect(trigger).toHaveText('Week')
    await expect(tabs).toHaveAttribute('inert', '')
    // Shrink the gap after the date before shifting the navigator over the sidebar.
    await page.setViewportSize({ width: 1075, height: 840 })
    const previous = header.getByRole('button', { name: 'Previous', exact: true })
    const sidebar = page.locator('[data-component="sidebar"]')
    await expect(sidebar).toBeVisible()
    await expect
      .poll(async () => {
        const edge = (await sidebar.boundingBox())!
        const arrow = (await previous.boundingBox())!
        return Math.abs(arrow.x - (edge.x + edge.width))
      })
      .toBeLessThanOrEqual(2)
    await expect(nextDay).toHaveCSS('opacity', '0')
    await title.hover()
    await expect(nextDay).toHaveCSS('opacity', '1')
    await nextDay.click()
    await expect(title).toHaveText('Dec 29 – Jan 4')
    await header.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(title).toHaveText('Jan 5 – 11')
    await today.click()
    await expect(title).toHaveText('Dec 28 – Jan 3')
    await page.setViewportSize({ width: 959, height: 840 })
    await page.mouse.move(0, 0)
    await previousDay.focus()
    await expect(previousDay).toHaveCSS('opacity', '1')
    const step = (await nextDay.boundingBox())!
    const search = (await header.getByRole('button', { name: /search/i }).boundingBox())!
    expect(step.x + step.width).toBeLessThanOrEqual(search.x)
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Dec 27 – Jan 2')
    await trigger.click()
    await header.getByRole('menuitem', { name: '3-day', exact: true }).click()
    await expect(trigger).toHaveText('3-day')
    await trigger.click()
    await header.getByRole('menuitem', { name: 'Agenda', exact: true }).click()
    await expect(trigger).toHaveText('Agenda')
    await trigger.click()
    await header.getByRole('menuitem', { name: /sidebar/i }).click()
    await trigger.click()
    await header.getByRole('menuitem', { name: 'Week', exact: true }).click()
    await page.setViewportSize({ width: 1600, height: 840 })
    await expect(tabs).not.toHaveAttribute('inert', '')
    await expect(tabs.getByRole('button', { name: 'Week', exact: true })).toBeVisible()
  })

  test(`${platform} view tabs use the available width with the sidebar open or collapsed`, async ({
    page,
  }) => {
    if (platform === 'desktop') await desktopBridge(page)
    await page.clock.setFixedTime(new Date(2027, 3, 29, 12))
    await page.addInitScript(() => {
      const settings = JSON.parse(localStorage.getItem('calino-settings') ?? '{"state":{}}')
      Object.assign(settings.state, {
        firstDayOfWeek: 1,
        sidebarWidth: 305,
        sidebarCollapsed: true,
        todayEnabled: true,
      })
      localStorage.setItem('calino-settings', JSON.stringify(settings))
    })
    await page.setViewportSize({ width: 1100 - extraSpace, height: 840 })
    await page.goto('/month')
    const header = page.locator('[data-component="header"]')
    await expect(header).toBeVisible({ timeout: 20_000 })
    const tabs = header.locator('[data-component="view-switcher"]')
    const trigger = header.locator('[data-component="view-dropdown-trigger"]')
    const previous = header.getByRole('button', { name: 'Previous', exact: true })
    await expect(header.locator('h1')).toHaveText('April')
    await expect(tabs).toBeVisible()
    await header.getByRole('button', { name: 'Toggle menu' }).click()
    await expect(tabs).toBeHidden()
    await expect(trigger).toBeInViewport()
    const aligned = (await previous.boundingBox())!.x
    await page.setViewportSize({ width: 1360 - extraSpace, height: 840 })
    await expect(tabs).toBeVisible()
    await expect.poll(async () => (await previous.boundingBox())!.x).toBe(aligned)
    await tabs.getByRole('button', { name: 'Week', exact: true }).click()
    await expect(header.locator('[data-component="week-title-next"]')).toBeVisible()
    await expect(tabs).toBeHidden()
    await trigger.click()
    await header.getByRole('menuitem', { name: 'Month', exact: true }).click()
    await expect(tabs).toBeVisible()

    // Tasks hides the navigator. The extra space becomes available as it closes.
    await page.setViewportSize({ width: 1220 - extraSpace, height: 840 })
    await expect(tabs).toBeHidden()
    await trigger.click()
    await header.getByRole('menuitem', { name: 'Tasks', exact: true }).click()
    await expect(tabs).toBeVisible()
    await tabs.getByRole('button', { name: 'Month', exact: true }).click()
    await expect(tabs).toBeHidden()
    await expect.poll(async () => (await previous.boundingBox())!.x).toBe(aligned)
  })

  test(`${platform} leaves equal space around the end tabs with all views enabled`, async ({
    page,
  }) => {
    if (platform === 'desktop') await desktopBridge(page)
    await page.addInitScript(() => {
      const settings = JSON.parse(localStorage.getItem('calino-settings') ?? '{"state":{}}')
      Object.assign(settings.state, {
        language: 'de',
        todayEnabled: true,
        journalEnabled: true,
        contactsEnabled: true,
      })
      localStorage.setItem('calino-settings', JSON.stringify(settings))
    })
    await page.setViewportSize({ width: 1920, height: 900 })
    await page.goto('/month')
    const tabs = page.locator('[data-component="view-switcher"]')
    const contacts = tabs.locator('button[data-view="contacts"]')
    await expect(tabs).toBeVisible()
    await expect(contacts).toBeVisible()
    const insetDifference = () =>
      tabs.evaluate((strip) => {
        const bounds = strip.getBoundingClientRect()
        const buttons = strip.querySelectorAll('button[data-view]')
        const left = buttons[0].getBoundingClientRect().left - bounds.left
        const right = bounds.right - buttons[buttons.length - 1].getBoundingClientRect().right
        return Math.abs(left - right)
      })
    await expect.poll(insetDifference).toBeLessThan(1)
    await contacts.click()
    await expect(page).toHaveURL(/\/contacts$/)
    await page.setViewportSize({ width: 1060, height: 900 })
    await expect(tabs).toBeHidden()
    await page.setViewportSize({ width: 1920, height: 900 })
    await expect(tabs).toBeVisible()
    await expect.poll(insetDifference).toBeLessThan(1)
  })

  test.describe(`${platform} touch input`, () => {
    test.use({ hasTouch: true })

    test(`${platform} week header shows the day arrows without hover`, async ({ page }) => {
      if (platform === 'desktop') await desktopBridge(page)
      await page.setViewportSize({ width: 1280 - extraSpace, height: 840 })
      await page.goto('/week')
      const next = page.locator('[data-component="week-title-next"]')
      await expect(next).toBeVisible({ timeout: 20_000 })
      await expect(next).toHaveCSS('opacity', '1')
      const title = page.locator('[data-component="header"] h1')
      const initial = await title.innerText()
      await next.tap()
      await expect(title).not.toHaveText(initial)
    })
  })
}

test('desktop title bar leaves room for a long localized week title', async ({ page }) => {
  await desktopBridge(page)
  await page.clock.setFixedTime(new Date(2026, 11, 31, 12))
  await page.setViewportSize({ width: 951, height: 720 })
  await page.addInitScript(() => {
    const settings = JSON.parse(localStorage.getItem('calino-settings') ?? '{"state":{}}')
    settings.state.language = 'fr'
    localStorage.setItem('calino-settings', JSON.stringify(settings))
  })
  await page.goto('/week')
  const bar = page.locator('[data-component="title-bar"]')
  const minimize = bar.getByRole('button', { name: 'Réduire' })
  await expect(minimize).toBeVisible()
  const settings = page
    .locator('[data-component="header"]')
    .getByRole('button', { name: 'Paramètres', exact: true })
  await expect(settings).toBeVisible()
  await expect
    .poll(async () => {
      const gear = await settings.boundingBox()
      const button = await minimize.boundingBox()
      return (
        !!gear &&
        !!button &&
        (gear.x + gear.width <= button.x || gear.y >= button.y + button.height)
      )
    })
    .toBe(true)
  await settings.click()
  await expect(page.locator('[data-component="settings-page"]')).toBeVisible()
})

test('desktop startup is opt-in and defaults to the tray', async ({ page }) => {
  await desktopBridge(page)
  await page.goto('/settings')
  const section = page.locator('[data-component="desktop-startup"]')
  const login = section.getByRole('checkbox', { name: 'Start Calino when I sign in' })
  const tray = section.getByRole('checkbox', { name: 'Start in the system tray' })
  const toggle = (id: string) =>
    section.locator(`[data-component="toggle"][data-setting="${id}"]`).click()
  await expect(login).not.toBeChecked()
  await expect(tray).toHaveCount(0)
  await toggle('login')
  await expect(tray).toBeChecked()
  await toggle('tray')
  await expect(tray).not.toBeChecked()
  await page.reload()
  await expect(login).toBeChecked()
  await expect(tray).not.toBeChecked()
  await page.evaluate(() => localStorage.setItem('test-failure', '1'))
  await toggle('login')
  await expect(section.getByRole('alert')).toContainText('Try again')
  await expect(login).toBeChecked()
  await page.evaluate(() => localStorage.removeItem('test-failure'))
  await toggle('login')
  await expect(tray).toHaveCount(0)
  for (const [mode, text] of [
    ['blocked', 'Startup apps'],
    ['stale', 'another location'],
  ]) {
    await page.evaluate((mode) => {
      localStorage.setItem('test-startup', mode)
      window.dispatchEvent(new Event('focus'))
    }, mode)
    await expect(section.getByRole('alert')).toContainText(text)
  }
  await toggle('login')
  await expect(tray).toBeChecked()
})

test('desktop view tabs get a subtle background only on translucent windows', async ({ page }) => {
  await desktopBridge(page)
  await page.setViewportSize({ width: 1680, height: 900 })
  await page.goto('/month')
  const tabs = page.locator('[data-component="view-switcher"]')
  await expect(tabs).toBeVisible()
  await expect(tabs).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  for (const main of ['blur', 'mica']) {
    await page.evaluate((main) => {
      localStorage.setItem('calino-window-effects', JSON.stringify({ main, mini: 'solid' }))
      window.dispatchEvent(new Event('calino-effects-changed'))
    }, main)
    await expect(page.locator('html')).toHaveAttribute('data-window-material', main)
    await expect(tabs).toHaveCSS('background-color', /rgba\(.+, 0\.04\d*\)/)
  }
})

test('desktop effects are independent for each window and leave the calendar solid', async ({
  page,
}) => {
  const popup = await desktopBridge(page, true)
  await page.goto('/settings')
  const dialog = popup.getByRole('dialog', { name: 'Mini calendar' })
  const root = page.locator('html')
  const section = page.locator('[data-component="desktop-effects"]')
  const main = section.getByRole('combobox', { name: 'Main window' })
  const mini = section.getByRole('combobox', { name: 'Mini calendar' })
  await expect(main).toHaveValue('solid')
  await expect(mini).toHaveValue('solid')
  const search = page.getByRole('combobox', { name: 'Search settings' })
  await search.fill('Mica')
  await page
    .getByRole('listbox')
    .getByRole('option', { name: /Window effects/ })
    .click()
  await main.selectOption('mica')
  await expect(root).toHaveAttribute('data-window-material', 'mica')
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toHaveAttribute('data-window-material')
  await expect(dialog).toHaveCSS('background-color', /^rgb\(/)
  await mini.selectOption('blur')
  await expect(dialog).toHaveAttribute('data-window-material', 'blur')
  await expect(dialog).toHaveAttribute('data-native-frame', 'true')
  await expect(dialog).toHaveCSS('background-color', / \/ 0\.58\)/)
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await expect(dialog).toHaveCSS('background-color', / \/ 0\.66\)/)
  await page.goto('/')
  await expect(root).toHaveAttribute('data-window-material', 'mica')
  await expect(page.locator('[data-component="sidebar"]')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)'
  )
  await expect(page.locator('[data-component="header"]')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)'
  )
  await expect(page.locator('[data-component="calendar-grid"]').first()).toHaveCSS(
    'background-color',
    /^rgb\(/
  )
  await expect(page.locator('#root')).toHaveCSS('background-color', / \/ 0\.(38|46)\)/)
  await page.setViewportSize({ width: 900, height: 720 })
  await expect(page.locator('[data-component="header"]')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)'
  )
  await expect(page.locator('[data-component="sidebar"]')).toHaveCSS('background-color', /^rgb\(/)
})

test('desktop effects follow the platform and system policy without losing preferences', async ({
  page,
}) => {
  const popup = await desktopBridge(page, true)
  await page.addInitScript(() => {
    localStorage.setItem('calino-window-effects', JSON.stringify({ main: 'mica', mini: 'blur' }))
  })
  await page.goto('/settings')
  const dialog = popup.getByRole('dialog', { name: 'Mini calendar' })
  const root = page.locator('html')
  const section = page.locator('[data-component="desktop-effects"]')
  const main = section.getByRole('combobox', { name: 'Main window' })
  const mini = section.getByRole('combobox', { name: 'Mini calendar' })
  const search = page.getByRole('combobox', { name: 'Search settings' })
  await expect(root).toHaveAttribute('data-window-material', 'mica')
  await expect(mini).toHaveValue('blur')
  await page.emulateMedia({ forcedColors: 'active' })
  await expect(root).not.toHaveAttribute('data-window-material')
  expect(
    await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-material') ?? '{}'))
  ).toMatchObject({ main: 'solid', mini: 'solid' })
  await page.emulateMedia({ forcedColors: 'none' })
  await expect(root).toHaveAttribute('data-window-material', 'mica')
  const support = (value: string) =>
    page.evaluate((value) => {
      localStorage.setItem('test-support', value)
      window.dispatchEvent(new Event('calino-effects-changed'))
    }, value)
  await support('disabled')
  await expect(section).toContainText('disabled window effects')
  await expect(root).not.toHaveAttribute('data-window-material')
  await expect(dialog).not.toHaveAttribute('data-window-material')
  await support('wayland')
  await expect(main).toHaveValue('solid')
  await expect(main.locator('option[value="mica"]')).toHaveCount(0)
  await expect(dialog).toHaveAttribute('data-window-material', 'blur')
  await expect(dialog).not.toHaveAttribute('data-native-frame')
  await expect(dialog).toHaveCSS('background-color', / \/ 0\.58\)/)
  for (const layer of ['html', 'body', '#root']) {
    await expect(popup.locator(layer)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  await main.selectOption('blur')
  await expect(root).toHaveAttribute('data-window-material', 'blur')
  await expect(page.locator('body')).toHaveCSS('clip-path', /round 12px/)
  const bar = page.locator('[data-component="title-bar"]')
  await bar.getByRole('button', { name: 'Maximize' }).click()
  await expect(page.locator('body')).toHaveCSS('clip-path', 'none')
  await mini.selectOption('solid')
  await expect(dialog).not.toHaveAttribute('data-window-material')
  await expect(dialog).toHaveCSS('background-color', /^rgb\(/)
  await support('unsupported')
  await expect(section).toHaveCount(0)
  await expect(root).not.toHaveAttribute('data-window-material')
  await search.fill('background blur')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('desktop startup and effects are absent in the browser', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.locator('[data-component="title-bar"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'General', exact: true })).toBeVisible()
  await expect(
    page.locator('[data-component="desktop-startup"], [data-component="desktop-effects"]')
  ).toHaveCount(0)
})

test('desktop shortcut recording and compact calendar quick entry', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2027, 0, 4, 12))
  const popup = await desktopBridge(page)
  await page.goto('/settings')
  const shortcut = page.locator('[data-component="shortcut-mini"]')
  await shortcut.click({ timeout: 6000 })
  await page.keyboard.press('Control+Alt+j')
  await expect(shortcut.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'J'])
  expect(
    await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-shortcut') ?? 'null'))
  ).toEqual({ mini: true, key: 'Ctrl+Alt+KeyJ' })
  await page.goto('/')
  await page.locator('.app').waitFor()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('calino-mini', { detail: true })))
  await expect(page.getByRole('dialog', { name: 'Mini calendar' })).toHaveCount(0)
  const dialog = popup.getByRole('dialog', { name: 'Mini calendar' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '2027-01-04' }).click()
  const input = dialog.getByRole('textbox')
  await input.fill('Team breakfast at 9am')
  await input.press('Enter')
  await expect(dialog.locator('p').filter({ hasText: /Team breakfast/i })).toBeVisible()
  const breakfast = dialog.locator('p').filter({ hasText: /Team breakfast/i })
  await dialog.getByRole('button', { name: '2026-12-29' }).click()
  await expect(breakfast).toBeVisible()
  await dialog.getByRole('button', { name: '2026-12-28' }).click()
  await expect(breakfast).toHaveCount(0)
  await dialog.getByRole('button', { name: '2026-12-29' }).click()
  await expect(breakfast).toBeVisible()
  await input.fill('Keep this draft')
  await popup.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('calino-mini', { detail: true })))
  await expect(input).toHaveValue('Keep this draft')
})

test('mini calendar week numbers follow the sidebar toggle and command', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2027, 0, 4, 12))
  const popup = await desktopBridge(page, true)
  await page.goto('/settings?tab=calendar')
  const toggle = page.getByRole('checkbox', {
    name: 'Show Week Numbers in Sidebar and Mini Calendar',
  })
  await expect(toggle).not.toBeChecked()
  const dialog = popup.getByRole('dialog', { name: 'Mini calendar' })
  const dates = dialog.getByRole('button', { name: /^\d{4}-\d{2}-\d{2}$/ })
  const numbers = dialog.locator('[data-component="mini-week-number"]')
  const agenda = dialog.locator('[data-component="mini-agenda"]')
  await expect(dates).toHaveCount(42)
  await expect(numbers).toHaveCount(0)
  const height = await agenda.evaluate((el) => el.clientHeight)
  await dialog.getByRole('textbox').fill('Keep this draft')

  await page
    .locator('[data-component="toggle"][data-setting="show-week-numbers-in-sidebar"]')
    .click()
  await expect(toggle).toBeChecked()
  await expect(numbers).toHaveText(['53', '1', '2', '3', '4', '5'])
  await expect(numbers.nth(1)).toHaveAccessibleName('Week 1')
  await expect(dialog.getByRole('textbox')).toHaveValue('Keep this draft')
  await expect(dates).toHaveCount(42)
  expect(await dates.first().evaluate((el) => el.offsetWidth)).toBeGreaterThanOrEqual(44)
  expect(await agenda.evaluate((el) => el.clientHeight)).toBe(height)
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(numbers).toHaveText(['5', '6', '7', '8', '9', '10'])
  const february = dialog.getByRole('button', { name: '2027-02-02' })
  await february.click()
  await expect(february).toHaveAttribute('aria-pressed', 'true')

  await page.goto('/month')
  const sidebar = page.locator('[data-component="mini-week-number"]')
  await expect(sidebar).toHaveText(['53', '1', '2', '3', '4'])
  await expect(numbers).toHaveText(['53', '1', '2', '3', '4', '5'])
  await page.getByRole('button', { name: 'Search or commands' }).click()
  const palette = page.locator('[data-component="command-palette"]')
  await palette.locator('input').first().fill('week numbers')
  await palette.getByText('Hide Week Numbers in Sidebar and Mini Calendar').click()
  await expect(sidebar).toHaveCount(0)
  await expect(numbers).toHaveCount(0)
  await expect(dates).toHaveCount(42)
})

for (const [firstDayOfWeek, start] of [
  [6, '2026-12-26'],
  [0, '2026-12-27'],
] as const) {
  test(`week numbers agree across the new year for rows starting on ${start}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(2027, 0, 4, 12))
    await page.addInitScript((firstDayOfWeek) => {
      const settings = JSON.parse(localStorage.getItem('calino-settings')!)
      Object.assign(settings.state, { firstDayOfWeek, showWeekNumbersInSidebar: true })
      localStorage.setItem('calino-settings', JSON.stringify(settings))
    }, firstDayOfWeek)
    const popup = await desktopBridge(page, true)
    await page.goto('/month')
    const numbers = ['53', '1', '2', '3', '4', '5']
    await expect(popup.getByRole('button', { name: start })).toBeVisible()
    await expect(popup.locator('[data-component="mini-week-number"]')).toHaveText(numbers)
    await expect(page.locator('[data-component="mini-week-number"]')).toHaveText(numbers)
    const month = page.locator('[data-component="calendar-grid"]').first()
    await month.getByText('53', { exact: true }).click()
    await expect(page).toHaveURL(/\/week/)
    await expect(page.getByText('W53', { exact: true })).toBeVisible()
  })
}

test('the mini calendar corner can be chosen and is remembered', async ({ page }) => {
  await desktopBridge(page)
  await page.goto('/settings')
  const corner = page.getByRole('combobox', { name: 'Mini calendar position' })
  await expect(corner).toHaveValue('bottom-right')
  await corner.selectOption({ label: 'Top left' })
  await expect(corner).toHaveValue('top-left')
  await page.reload()
  await expect(corner).toHaveValue('top-left')
})

test('German quick settings switches retain their full width', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'calino-settings',
      JSON.stringify({ state: { language: 'de', hasCompletedOnboarding: true }, version: 4 })
    )
  )
  await page.goto('/')
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .first()
    .hover({ timeout: 6000 })
  const switches = page.locator('[class*="toggleSwitch"]:visible')
  await expect(switches.first()).toHaveCSS('width', '36px')
  await expect(switches.last()).toHaveCSS('width', '36px')
})

test('onboarding describes local device storage', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('calino-settings'))
  await page.goto('/')
  await expect(
    page.getByText('Your data is stored locally on this device.', { exact: false }).first()
  ).toBeVisible()
})

test('German preview uses the configured short date and translated description', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const calendar = {
      id: 'calendar-de',
      name: 'Test',
      color: '#3366ad',
      isVisible: true,
      isDefault: true,
    }
    const event = {
      id: 'de-day',
      title: 'Kaffeepause',
      calendarId: calendar.id,
      start: '2026-12-07',
      end: '2026-12-08',
      isAllDay: true,
      type: 'event',
    }
    localStorage.setItem(
      'calino-storage',
      JSON.stringify({ state: { calendars: [calendar], events: [event] }, version: 1 })
    )
    localStorage.setItem(
      'calino-settings',
      JSON.stringify({
        state: { language: 'de', dateFormat: 'dd.MM.yyyy', hasCompletedOnboarding: true },
        version: 4,
      })
    )
  })
  await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
  await page.goto('/month')
  await page
    .locator('[data-component="event-card"]')
    .filter({ hasText: 'Kaffeepause' })
    .first()
    .click({ timeout: 6000 })
  await expect(page.locator('[data-component="event-preview"]')).toContainText('07.12.2026')
  await expect(page.locator('[data-component="event-preview"]')).toContainText(
    'Beschreibung hinzufügen'
  )
})

for (const backend of ['portal', 'portal1', 'manual', 'x11']) {
  test(`Linux desktop shortcuts: ${backend}`, async ({ page }) => {
    await page.addInitScript((backend) => {
      localStorage.setItem('calino-shortcut-toggle', 'Ctrl+Alt+KeyC')
      Object.assign(window, {
        __TAURI__: {
          core: {
            invoke: async (cmd: string, args: unknown) => {
              if (cmd === 'shortcut_backend') return backend
              if (cmd === 'set_shortcut') sessionStorage.setItem('direct', 'yes')
              if (cmd === 'portal_shortcuts') sessionStorage.setItem('portal', JSON.stringify(args))
            },
          },
        },
      })
    }, backend)
    await page.goto('/settings')
    const card = page.locator('[data-component="desktop-shortcuts"]')
    await expect(card.locator('code')).toHaveText(['Calino --toggle', 'Calino --mini'])
    await expect(card.locator('[data-component="shortcut-toggle"]')).toHaveCount(
      backend === 'x11' ? 1 : 0
    )
    expect(await page.evaluate(() => sessionStorage.getItem('direct'))).toBe(
      backend === 'x11' ? 'yes' : null
    )
    const configure = card.getByRole('button', { name: 'Configure' })
    if (!backend.startsWith('portal')) {
      await expect(configure).toHaveCount(0)
      return
    }
    const request = () =>
      page.evaluate(() => JSON.parse(sessionStorage.getItem('portal') ?? 'null'))
    expect(await request()).toBeNull()
    await configure.click()
    const disable = card.getByRole('button', { name: 'Disable' })
    await expect(disable).toBeVisible()
    expect(await request()).toMatchObject({ configure: true, enabled: true })
    await page.reload()
    await expect(disable).toBeVisible()
    expect(await request()).toMatchObject({ configure: false, enabled: true })
    await expect(configure).toHaveCount(backend === 'portal' ? 1 : 0)
    await disable.click()
    await expect(configure).toBeEnabled()
    expect(await request()).toMatchObject({ enabled: false })
  })
}

test('a hidden desktop launch keeps the configured view until the first show', async ({ page }) => {
  await desktopBridge(page)
  await page.setViewportSize({ width: 380, height: 620 })
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    const settings = JSON.parse(localStorage.getItem('calino-settings') ?? '{"state":{}}')
    settings.state.defaultView = 'month'
    localStorage.setItem('calino-settings', JSON.stringify(settings))
  })
  await page.goto('/')
  await expect(page).toHaveURL(/\/month$/)
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible()
})

test('cold desktop launch opens compact calendar without an event', async ({ page }) => {
  const popup = await desktopBridge(page, true)
  await page.goto('/')
  await expect(popup.getByRole('dialog', { name: 'Mini calendar' })).toBeVisible()
  await expect(page.locator('.app')).toBeVisible()
})

test('declining Wayland configuration leaves a manual fallback and no opt-in', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI__: {
        core: {
          invoke: async (cmd: string) => {
            if (cmd === 'shortcut_backend') return 'portal'
            if (cmd === 'portal_shortcuts') throw new Error('Cancelled')
          },
        },
      },
    })
  })
  await page.goto('/settings')
  const card = page.locator('[data-component="desktop-shortcuts"]')
  await card.getByRole('button', { name: 'Configure' }).click()
  await expect(card.getByRole('alert')).toBeVisible()
  await expect(card.locator('code')).toHaveText(['Calino --toggle', 'Calino --mini'])
  expect(await page.evaluate(() => localStorage.getItem('calino-portal-enabled'))).toBeNull()
})

test('web settings omit native shortcuts', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.locator('[data-component="general-settings"]')).toBeVisible()
  await expect(page.locator('[data-component="desktop-shortcuts"]')).toHaveCount(0)
})

test.describe('mini calendar, ahead of UTC', () => {
  test.use({ timezoneId: 'Europe/Copenhagen' })
  // Noon on 25 December 2026 in Copenhagen.
  const christmas = new Date(Date.UTC(2026, 11, 25, 11))

  async function openMini(page: import('@playwright/test').Page) {
    await page.clock.setFixedTime(christmas)
    const popup = await desktopBridge(page)
    await popup.clock.setFixedTime(christmas)
    await page.goto('/')
    await page.locator('.app').waitFor()
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent('calino-mini', { detail: true }))
    )
    const dialog = popup.getByRole('dialog', { name: 'Mini calendar' })
    await expect(dialog).toBeVisible()
    return dialog
  }

  test('quick add reads dotted dates and keeps all-day events on their day', async ({ page }) => {
    const dialog = await openMini(page)
    const input = dialog.getByRole('textbox')
    const add = async (text: string) => {
      await input.fill(text)
      await input.press('Enter')
      await expect(input).toHaveValue('')
    }
    const row = (title: string) => dialog.locator('p').filter({ hasText: title })

    // No date typed: the event belongs to the selected day.
    await add('Water plants')
    await expect(row('Water plants')).toHaveText('Water plants')

    await add('26.12. My event name')
    await add('27. december Brunch')
    await dialog.getByRole('button', { name: '2026-12-26' }).click()
    await expect(row('My event name')).toHaveText('My event name')
    await expect(row('Water plants')).toHaveCount(0)
    await dialog.getByRole('button', { name: '2026-12-27' }).click()
    await expect(row('Brunch')).toHaveText('Brunch')
    await expect(row('My event name')).toHaveCount(0)
  })

  test('adding something for another day jumps there and names the day', async ({ page }) => {
    const dialog = await openMini(page)
    const input = dialog.getByRole('textbox')
    await input.fill('4.1. Dentist')
    await input.press('Enter')
    await expect(dialog.getByRole('button', { name: '2027-01-04' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(dialog.locator('p').filter({ hasText: 'Dentist' })).toHaveText('Dentist')
    await expect(dialog.getByRole('status')).toHaveText(/Dentist · January 4(th)?, 2027/)
  })

  test('a long agenda scrolls on its own, below the month', async ({ page }) => {
    await page.addInitScript(() => {
      const calendar = {
        id: 'cal',
        name: 'Test',
        color: '#3366ad',
        isVisible: true,
        isDefault: true,
      }
      const events = Array.from({ length: 14 }, (_, i) => ({
        id: `busy-${i}`,
        title: `Busy ${i}`,
        calendarId: 'cal',
        start: '2026-12-25',
        end: '2026-12-25',
        isAllDay: true,
        type: 'event',
      }))
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({ state: { calendars: [calendar], events }, version: 1 })
      )
    })
    const dialog = await openMini(page)
    const agenda = dialog.locator('[data-component="mini-agenda"]')
    await expect(agenda.locator('p')).toHaveCount(14)
    const overflow = (el: Element) => el.scrollHeight - el.clientHeight
    expect(await agenda.evaluate(overflow)).toBeGreaterThan(0)
    expect(await dialog.evaluate(overflow)).toBe(0)
    await agenda.locator('p').last().scrollIntoViewIfNeeded()
    await expect(dialog.getByRole('button', { name: '2026-12-25' })).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('textbox')).toBeInViewport({ ratio: 1 })
  })

  const row = (dialog: import('@playwright/test').Locator, title: string | RegExp) =>
    dialog.locator('p').filter({ hasText: title })

  test('an event can be edited and deleted without leaving the mini calendar', async ({ page }) => {
    const dialog = await openMini(page)
    const input = dialog.getByRole('textbox')
    await input.fill('Team sync at 14:00')
    await input.press('Enter')

    // Straight from the confirmation of what was just added.
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(dialog.getByRole('form', { name: 'Edit event' })).toBeVisible()
    await dialog.getByRole('textbox', { name: 'Event title' }).fill('Team retro')
    await dialog.getByRole('textbox', { name: 'Location' }).fill('Room 2')
    await dialog.getByLabel('Start time').fill('15:30')
    // The end moves along with the start.
    await expect(dialog.getByLabel('End time')).toHaveValue('16:30')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByRole('status')).toHaveText('Saved “Team retro”')
    await expect(row(dialog, 'Team retro')).toHaveText(/(15:30|3:30 PM) Team retro/i)

    // And later from the list.
    await dialog.getByRole('button', { name: /Team retro/ }).click()
    await expect(dialog.getByRole('textbox', { name: 'Location' })).toHaveValue('Room 2')
    await expect(dialog.getByLabel('End time')).toHaveValue('16:30')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(dialog.getByRole('form')).toBeVisible()
    await dialog.getByRole('button', { name: 'Confirm delete' }).click()
    await expect(dialog.getByRole('status')).toHaveText('Deleted “Team retro”')
    await expect(row(dialog, 'Team retro')).toHaveCount(0)
  })

  test('an edit survives hiding the window, and Escape leaves the editor', async ({ page }) => {
    const dialog = await openMini(page)
    const popup = dialog.page()
    const input = dialog.getByRole('textbox')
    await input.fill('Errand')
    await input.press('Enter')
    await dialog.getByRole('button', { name: /Errand/ }).click()
    const title = dialog.getByRole('textbox', { name: 'Event title' })
    await title.fill('Half typed')
    await popup.evaluate(() => window.dispatchEvent(new CustomEvent('calino-message')))
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent('calino-mini', { detail: true }))
    )
    await expect(title).toHaveValue('Half typed')
    await popup.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(row(dialog, 'Errand')).toHaveText('Errand')
  })

  test('one occurrence of a repeating event can be changed or deleted', async ({ page }) => {
    await page.addInitScript(() => {
      const calendar = { id: 'cal', name: 'Test', color: '#3366ad', isVisible: true }
      const event = {
        id: 'standup',
        title: 'Standup',
        calendarId: 'cal',
        start: '2026-12-25T09:00:00',
        end: '2026-12-25T09:15:00',
        isAllDay: false,
        type: 'event',
        rruleString: 'FREQ=DAILY',
      }
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({ state: { calendars: [calendar], events: [event] }, version: 1 })
      )
    })
    const dialog = await openMini(page)
    const rows = dialog.locator('p')
    await expect(rows).toHaveCount(7)

    await rows.nth(1).getByRole('button').click()
    await dialog.getByRole('textbox', { name: 'Event title' }).fill('Moved standup')
    await expect(dialog.getByRole('radio', { name: 'This event only' })).toBeChecked()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(rows.nth(1)).toHaveText(/Moved standup/)
    await expect(row(dialog, 'Moved standup')).toHaveCount(1)
    await expect(rows).toHaveCount(7)

    await rows.nth(2).getByRole('button').click()
    await dialog.getByRole('radio', { name: 'All events' }).check()
    await expect(dialog.getByLabel('Start', { exact: true })).toBeDisabled()
    await dialog.getByRole('radio', { name: 'This event only' }).check()
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await dialog.getByRole('button', { name: 'Confirm delete' }).click()
    await expect(rows).toHaveCount(6)
  })

  test('an event in a read-only calendar can be opened but not changed', async ({ page }) => {
    await page.addInitScript(() => {
      const calendar = {
        id: 'cal',
        name: 'Feed',
        color: '#3366ad',
        isVisible: true,
        readOnly: true,
      }
      const event = {
        id: 'holiday',
        title: 'Holiday',
        calendarId: 'cal',
        start: '2026-12-25',
        end: '2026-12-25',
        isAllDay: true,
        type: 'event',
      }
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({ state: { calendars: [calendar], events: [event] }, version: 1 })
      )
    })
    const dialog = await openMini(page)
    await dialog.getByRole('button', { name: /Holiday/ }).click()
    await expect(dialog.getByRole('textbox', { name: 'Event title' })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Save' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  })

  test('edits and deletes made there reach the server', async ({ page, baseURL }) => {
    const collection = '/dav/calendars/user/mini-edit/'
    const prefix = encodeURIComponent(collection)
    const stored = async (uid: string): Promise<string> => {
      const response = await page.request.get(
        `${baseURL}/mock-caldav/__test__/dump?prefix=${prefix}`
      )
      const resources = (await response.json()) as Record<string, string>
      return (
        Object.values(resources)
          .find((body) => body.includes(`UID:${uid}`))
          ?.replace(/\r\n[ \t]/g, '') ?? ''
      )
    }
    await page.request.post(`${baseURL}/mock-caldav/__test__/reset?prefix=${prefix}`)
    const put = (uid: string, lines: string[]) =>
      page.request.put(`${baseURL}/mock-caldav${collection}${uid}.ics`, {
        data: [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VEVENT',
          `UID:${uid}`,
          'DTSTAMP:20261201T090000Z',
          ...lines,
          'END:VEVENT',
          'END:VCALENDAR',
          '',
        ].join('\r\n'),
      })
    await put('mini-single', [
      'SUMMARY:Haircut',
      'DTSTART:20261225T140000Z',
      'DTEND:20261225T150000Z',
    ])
    // Mondays at 9 in New York, begun in summer and edited in winter.
    await put('mini-series', [
      'SUMMARY:Call',
      'DTSTART;TZID=America/New_York:20260601T090000',
      'DTEND;TZID=America/New_York:20260601T100000',
      'RRULE:FREQ=WEEKLY',
    ])
    await seedAccount(page, {
      id: 'mini-edit-account',
      name: 'Mock',
      serverUrl: `${baseURL}/mock-caldav/dav/`,
      username: 'user',
      password: 'pass',
      calendars: [
        {
          id: 'cal-mini-edit',
          name: 'Events',
          path: 'calendars/user/mini-edit/',
          isDefault: true,
          color: '#2563EB',
          supportedComponents: ['VEVENT'],
        },
      ],
    })
    const dialog = await openMini(page)

    await dialog.getByRole('button', { name: /Haircut/ }).click({ timeout: 15_000 })
    await dialog.getByRole('textbox', { name: 'Location' }).fill('Main Street')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => stored('mini-single')).toContain('LOCATION:Main Street')
    expect(await stored('mini-single')).toContain('DTSTART:20261225T140000Z')

    await dialog.getByRole('button', { name: /Call/ }).click()
    await dialog.getByRole('radio', { name: 'All events' }).check()
    await expect(dialog.getByLabel('Start time')).toHaveValue('15:00')
    await dialog.getByLabel('Start time').fill('16:00')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect
      .poll(() => stored('mini-series'))
      .toContain('DTSTART;TZID=America/New_York:20260601T100000')
    expect(await stored('mini-series')).toContain('DTEND;TZID=America/New_York:20260601T110000')

    await dialog.getByRole('button', { name: /Haircut/ }).click()
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await dialog.getByRole('button', { name: 'Confirm delete' }).click()
    await expect.poll(() => stored('mini-single'), { timeout: 15_000 }).toBe('')
  })
})
