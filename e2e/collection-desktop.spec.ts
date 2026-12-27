import { test, expect } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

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
})
