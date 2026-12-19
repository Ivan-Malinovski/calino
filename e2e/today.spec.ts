import { test, expect, type Page } from '@playwright/test'
import { landscape, places, regionOf } from '../src/features/calendar/lib/todayArtwork'
import { clearState, STORAGE_KEYS } from './fixtures/localstorage'

test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 920 } })
const view = '[data-component="today-view"]'
async function customize(page: Page) {
  await page.getByRole('button', { name: 'Options for Schedule' }).click()
  await page.getByRole('button', { name: 'Customize Today', exact: true }).click()
  await expect(optionsDialog(page)).toBeVisible()
}
const optionsDialog = (page: Page) => page.getByRole('dialog', { name: 'Customize Today' })
const modal = '[data-component="modal-card"]'
const warning = '[data-component="overlap-hint"]'

async function seed(page: Page, withBirthday = false, itinerary: string[] = []) {
  await clearState(page)
  await page.clock.setFixedTime(new Date('2026-12-14T10:10:00Z'))
  await page.addInitScript(
    ({ keys, withBirthday, itinerary }) => {
      if (sessionStorage.getItem('today-seeded')) return
      sessionStorage.setItem('today-seeded', '1')
      const settings = JSON.parse(localStorage.getItem(keys.settings)!)
      Object.assign(settings.state, {
        timeFormat: '24h',
        journalEnabled: true,
        defaultView: 'week',
      })
      localStorage.setItem(keys.settings, JSON.stringify(settings))
      const day = '2026-12-14'
      const calendars = [
        {
          id: 'work',
          name: 'Work',
          color: '#385ecf',
          isVisible: true,
          isDefault: true,
          showTasksInViews: true,
          supportedComponents: ['VEVENT', 'VTODO', 'VJOURNAL'],
        },
      ]
      const event = (title: string, start: string, end: string, date = day) => ({
        id: title,
        title,
        calendarId: 'work',
        type: 'event',
        start: `${date}T${start}:00Z`,
        end: `${date}T${end}:00Z`,
        isAllDay: false,
      })
      const task = (title: string, dueDate: string) => ({
        id: title,
        title,
        type: 'task',
        calendarId: 'work',
        start: dueDate,
        end: dueDate,
        isAllDay: true,
        dueDate,
      })
      const events = [
        {
          ...event('Team week', '00:00', '00:00'),
          start: day,
          end: day,
          isAllDay: true,
          transparency: 'transparent',
        },
        event('Morning stand-up', '09:00', '09:30'),
        { ...event('Design review', '10:30', '11:15'), location: 'Studio 2 · North wing' },
        {
          ...event('Lunch with Nina', '12:30', '13:30'),
          travelDuration: 15,
          location: 'Juniper Café',
          color: '#9952b8',
        },
        event('Roadmap planning', '15:00', '16:00'),
        {
          ...event('Evening swim', '17:00', '18:00'),
          travelDuration: 15,
          location: 'Riverside pool',
          color: '#9952b8',
        },
        event('Team planning', '09:15', '10:15', '2026-12-15'),
        task('Send review notes', day),
        task('Book train tickets', day),
        task('Pick up the library books', '2026-12-08'),
        task('Pay invoice', '2026-12-09'),
        task('Call the plumber', '2026-12-11'),
        task('Send the receipt', '2026-12-12'),
        task('Return parcel', '2026-12-13'),
        task('Prepare workshop', '2026-12-16'),
      ]
      itinerary.forEach((title, index) => {
        events.push(event(title, '11:00', '12:00', `2026-12-${15 + index}`))
      })
      if (withBirthday) {
        calendars.push({ ...calendars[0], id: 'hidden', isVisible: false, isDefault: false })
        events.push({ ...event('Anniversary', '10:00', '11:00'), calendarId: 'hidden' })
        events[0].title = 'Birthday picnic'
      }
      localStorage.setItem(
        keys.calendar,
        JSON.stringify({ state: { calendars, events }, version: 2 })
      )
    },
    { keys: STORAGE_KEYS, withBirthday, itinerary }
  )
}

test('Today shows the next event, travel-aware free time and tomorrow', async ({ page }) => {
  await seed(page)
  await page.goto('/week')
  await page.locator('[data-component="view-switcher"] [data-view="today"]').click()
  const today = page.locator(view)
  await expect(today.getByRole('heading', { level: 1 })).toContainText('Monday')
  await expect(today.getByText('Team week')).toBeVisible()
  await expect(today.getByText('Up next in 20 min.')).toBeVisible()
  await expect(today.getByText('Team planning')).toBeVisible()
  await today.getByRole('button', { name: /1h free · 11:15 – 12:15/ }).click()
  const editor = page.locator(modal)
  await expect(editor.getByLabel('Start time')).toHaveValue('11:15')
  await expect(editor.getByLabel('End time')).toHaveValue('12:15')
  await expect(editor.locator(warning)).toHaveCount(0)
  await editor.getByLabel('End time').fill('12:30')
  await editor.getByLabel('End time').blur()
  await expect(editor.locator(warning)).toContainText('Lunch with Nina')
  await editor.locator(warning).getByRole('button').first().click()
  await expect(editor.getByLabel('Start time')).toHaveValue('13:30')
  await expect(editor.getByLabel('End time')).toHaveValue('14:45')
  await expect(editor.locator(warning)).toHaveCount(0)
})

test('completing a task draws one check and sparks, never on reopen or reduced motion', async ({ page }) => {
  await seed(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/today')
  const check = page.locator(view).getByRole('checkbox', { name: 'Book train tickets' })
  const burst = page.locator('[data-component="task-completion-burst"]')
  await check.focus()
  await page.keyboard.press('Space')
  await expect(check).toBeChecked()
  await expect(burst.locator('svg')).toBeVisible()
  await expect(burst.locator('i')).toHaveCount(8)
  await expect(burst).toHaveCSS('pointer-events', 'none')
  await expect(burst).toHaveCount(0)
  await check.uncheck()
  await expect(burst).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await check.check()
  await expect(check).toBeChecked()
  await expect(burst).toHaveCount(0)
})

for (const surface of ['today', 'sidebar', 'tasks', 'month'] as const) {
  test(`completion holds the struck row until the last spark on ${surface}`, async ({ page }) => {
    await seed(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(surface === 'sidebar' ? '/month' : `/${surface}`)
    if (surface === 'sidebar') {
      const header = page.locator('[data-component="tasks-header"]')
      if ((await header.getAttribute('aria-expanded')) === 'false') await header.click()
    }
    const selector = {
      today: `${view} [data-group="overdue"] input`,
      sidebar: '[data-component="mini-task-checkbox"]',
      tasks: '[data-component="task-checkbox"]',
      month: '[data-component="calendar-grid"] [data-component="event-card"] button[aria-label*="completion" i]',
    }[surface]
    const controls = page.locator(selector)
    const first = controls.first()
    await expect(controls.nth(1)).toBeVisible()
    await first.scrollIntoViewIfNeeded()
    await page.addStyleTag({ content: '[data-component="task-completion-burst"] * { animation-play-state: paused !important }' })
    const next = await controls.nth(1).elementHandle()
    const origin = await first.elementHandle()
    // Wait for entry motion (the sidebar slides newly mounted rows in).
    await expect(first).toBeVisible()
    await first.click({ trial: true })
    const top = await next.evaluate((el) => el.getBoundingClientRect().top)
    await first.click()
    const burst = page.locator('[data-component="task-completion-burst"]')
    await expect(burst.locator('svg')).toBeVisible()
    // Freeze just before the last spark disappears. No real-time sleeps.
    await burst.evaluate((el) => {
      for (const animation of el.getAnimations({ subtree: true })) animation.currentTime = 600
    })
    expect(await origin.evaluate((el) => el.isConnected)).toBe(true)
    expect(await next.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(top, 0)
    if (surface === 'today') {
      await controls.nth(1).click()
      await expect(burst).toHaveCount(2)
    }
    await burst.first().evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()))
    if (surface === 'today') {
      await expect(burst).toHaveCount(1)
      await expect.poll(() => origin.evaluate((el) => el.isConnected)).toBe(false)
      expect(await next.evaluate((el) => el.isConnected)).toBe(true)
      await burst.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()))
    }
    await expect(burst).toHaveCount(0)
    await expect.poll(() => origin.evaluate((el) => el.isConnected)).toBe(false)
  })
}

test('tasks can be completed or scheduled without changing their due dates', async ({ page }) => {
  await seed(page)
  await page.goto('/today')
  const today = page.locator(view)
  const overdue = today.locator('[data-group="overdue"]')
  await expect(overdue).toContainText('Pick up the library books')
  await expect(overdue.getByRole('checkbox')).toHaveCount(3)
  await overdue.getByRole('button', { name: '+2 more' }).click()
  await expect(overdue.getByRole('checkbox')).toHaveCount(5)
  await overdue.getByRole('button', { name: 'Schedule Return parcel' }).click()
  await expect(overdue.getByRole('button', { name: 'Today · 11:15' })).toBeVisible()
  await overdue.getByRole('button', { name: 'Less' }).click()
  await expect(overdue.getByRole('checkbox')).toHaveCount(3)
  await expect(overdue.getByRole('button', { name: 'Today · 11:15' })).toHaveCount(0)
  await expect(today.locator('[data-group="upcoming"]')).toContainText('Prepare workshop')
  const check = today.getByRole('checkbox', { name: 'Book train tickets' })
  await check.check()
  await expect(check).toBeChecked()
  await today.getByRole('button', { name: 'Schedule Send review notes' }).click()
  await today.getByRole('button', { name: 'Today · 11:15' }).click()
  const editor = page.locator(modal)
  await expect(editor.getByPlaceholder('Event title')).toHaveValue('Send review notes')
  await expect(editor.getByLabel('Start time')).toHaveValue('11:15')
  await editor.locator('[data-component="modal-save"]').click()
  await expect(editor).toBeHidden()
  await expect(
    today.locator('[data-group="due"]').getByRole('checkbox', { name: 'Send review notes' })
  ).not.toBeChecked()
  await expect(today.getByRole('button', { name: /11:15.*Send review notes/ })).toBeVisible()
  await today.getByText('Write about today…').click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('Today on mobile remembers sections and restores Agenda when disabled', async ({ page }) => {
  await seed(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await expect(page).toHaveURL(/\/agenda$/)
  await page.locator('[data-component="nav-more"]').click()
  await page
    .locator('[data-component="nav-expanded-grid"]')
    .getByText('Today', { exact: true })
    .click()
  const today = page.locator(view)
  await expect(today.getByText('Design review').last()).toBeVisible()
  expect(await today.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await customize(page)
  await optionsDialog(page).getByRole('checkbox', { name: 'Tomorrow preview' }).uncheck()
  await optionsDialog(page).getByLabel('Open Today on startup').check()
  await page.goto('/')
  await expect(page).toHaveURL(/\/today$/)
  await expect(today).toBeVisible()
  await expect(today.getByText('Team planning')).toHaveCount(0)
  await customize(page)
  await optionsDialog(page).getByRole('button', { name: 'Disable Today' }).click()
  await expect(page).toHaveURL(/\/agenda$/)
  await page.goto('/today')
  await expect(page).toHaveURL(/\/agenda$/)
})

test('overlap advice excludes the edited event and allows deliberate overlaps', async ({
  page,
}) => {
  await seed(page)
  await page.goto('/today')
  await page
    .locator(view)
    .getByRole('button', { name: /Up next.*Design review/ })
    .first()
    .click()
  const editor = page.locator(modal)
  await expect(editor.getByLabel('Start time')).toHaveValue('10:30')
  await expect(editor.locator(warning)).toHaveCount(0)
  await editor.getByLabel('End time').fill('13:00')
  await editor.getByLabel('End time').blur()
  await expect(editor.locator(warning)).toContainText('Lunch with Nina')
  await editor.locator('[data-component="modal-save"]').click()
  await expect(editor).toBeHidden()
  await expect(
    page.locator(view).getByRole('button', { name: /10:30.*13:00.*Design review/ })
  ).toBeVisible()
})

test('Settings search can turn Today off and restore the usual desktop start view', async ({
  page,
}) => {
  await seed(page)
  await page.goto('/settings')
  await page.getByRole('combobox', { name: 'Search settings' }).fill('Today view')
  await page.getByRole('option', { name: /Today view/ }).click()
  await page.locator('[data-setting="today-startup"] label').click()
  await page.goto('/')
  await expect(page).toHaveURL(/\/today$/)
  await page.goto('/settings?tab=calendar')
  await page.locator('[data-setting="today-enabled"] label').click()
  await page.goto('/')
  await expect(page).toHaveURL(/\/week$/)
  await expect(page.locator('[data-component="view-switcher"] [data-view="today"]')).toHaveCount(0)
})

test('Today changes from night to sunrise and rolls over to an empty day after wake', async ({
  page,
}) => {
  await clearState(page)
  await page.clock.setFixedTime(new Date('2026-12-14T23:59:00Z'))
  await page.goto('/today')
  const today = page.locator(view)
  await expect(today.locator('[data-phase="night"]')).toContainText('Monday')
  await expect(today.getByText('No events today')).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-12-15T07:00:00Z'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(today.locator('[data-phase="dawn"]')).toContainText('Tuesday')
  await expect(today.getByRole('button', { name: /9h free/ })).toBeVisible()
})

test('right-click customizes Today cards and scheduling hours control suggestions', async ({
  page,
}) => {
  await seed(page)
  await page.goto('/today')
  const schedule = page.locator('[data-today-card="schedule"]')
  const title = schedule.getByRole('heading', { name: /Schedule/ })
  await title.click({ button: 'right' })
  await page.getByRole('button', { name: 'Hide All-day events' }).click()
  await expect(schedule.getByText('Team week')).toHaveCount(0)
  await title.click({ button: 'right' })
  await page.getByRole('button', { name: 'Scheduling hours' }).click()
  const hours = page.locator('[data-setting="scheduling-hours"]')
  await expect(hours).toBeInViewport()
  const weekdays = hours.getByRole('group', { name: 'Weekdays' })
  const start = weekdays.getByLabel('Start time')
  await start.fill('19:00')
  await expect(weekdays.getByRole('alert')).toBeVisible()
  await start.fill('14:00')
  await expect(weekdays.getByRole('alert')).toHaveCount(0)
  await hours.getByRole('group', { name: 'Weekends' }).getByRole('checkbox').check()
  await page.goto('/today')
  await expect(schedule.getByText('Team week')).toHaveCount(0)
  await expect(schedule.getByText(/14:00 – 15:00/)).toBeVisible()
  await expect(schedule.getByText(/11:15 – 12:15/)).toHaveCount(0)
  await page.locator(view).getByRole('button', { name: 'Schedule Send review notes' }).click()
  await expect(page.getByRole('button', { name: 'Today · 14:00' })).toBeVisible()
  await page.goto('/settings?tab=calendar')
  await hours.getByRole('button', { name: 'Monday' }).click()
  await page.goto('/today')
  await expect(schedule.getByText(/ free · /)).toHaveCount(0)
  await schedule.getByText('Design review').click()
  const editor = page.locator(modal)
  await editor.getByLabel('End time').fill('13:00')
  await editor.getByLabel('End time').blur()
  await expect(editor.locator(warning)).toContainText('Lunch with Nina')
  await expect(editor.locator(warning).getByRole('button')).toHaveCount(0)
})

test('long press hides a card, Customize Today restores it and scrolling cancels a hold', async ({
  page,
}) => {
  await seed(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/today')
  const schedule = page.locator('[data-today-card="schedule"]')
  const target = schedule.getByRole('heading', { name: /Schedule/ })
  const touch = { pointerType: 'touch', isPrimary: true, button: 0, clientX: 60, clientY: 270 }
  await target.dispatchEvent('pointerdown', touch)
  await target.dispatchEvent('pointermove', { ...touch, clientY: 200 })
  await target.dispatchEvent('pointerup', touch)
  const hide = page.getByRole('button', { name: 'Hide Schedule', exact: true })
  await expect(hide).toHaveCount(0)
  await target.dispatchEvent('pointerdown', touch)
  await expect(hide).toBeVisible()
  await target.dispatchEvent('pointerup', touch)
  await hide.click()
  await expect(schedule).toHaveCount(0)
  await page.getByRole('button', { name: 'Options for Tasks' }).click()
  await page.getByRole('button', { name: 'Customize Today', exact: true }).click()
  await optionsDialog(page).getByLabel('Schedule', { exact: true }).check()
  await optionsDialog(page).getByRole('button', { name: 'Close' }).click()
  await expect(optionsDialog(page)).toBeHidden()
  await expect(schedule).toBeVisible()
})

test('Today banner responds to visible events, season, shuffle and privacy controls', async ({
  page,
}) => {
  await seed(page, true)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  const art = banner.locator('svg[data-season]')
  await expect(art).toHaveAttribute('data-season', 'winter')
  expect(
    (await banner.boundingBox())!.y - (await page.locator(view).boundingBox())!.y
  ).toBeGreaterThanOrEqual(14)
  await expect(banner).toHaveCSS('border-top-style', 'solid')
  await expect(banner).toHaveCSS('border-top-width', '1px')
  const balloons = art.locator('[data-occasion="birthday"]')
  await expect(balloons).toBeVisible()
  const original = await art.getAttribute('data-place')
  const options = banner.getByRole('button', { name: 'Options for Daily banner' })
  await expect(options).toHaveCSS('opacity', '0')
  await options.focus()
  await expect(options).toHaveCSS('opacity', '1')
  await options.blur()
  await banner.hover()
  await expect(options).toHaveCSS('opacity', '1')
  await options.click()
  await page.getByRole('button', { name: 'Change scenery' }).click()
  await expect(art).not.toHaveAttribute('data-place', original!)
  await expect(balloons).toBeVisible()
  for (const width of [320, 500, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    const card = (await banner.boundingBox())!
    const icon = (await balloons.boundingBox())!
    expect(icon.x).toBeGreaterThan(card.x + card.width * 0.6)
    expect(icon.x + icon.width).toBeLessThan(card.x + card.width)
    expect(icon.y + icon.height).toBeLessThan(card.y + card.height)
  }
  await customize(page)
  await page.getByLabel('Southern Hemisphere seasons').check()
  await expect(art).toHaveAttribute('data-season', 'summer')
  await page.getByLabel('Event-inspired artwork').uncheck()
  await expect(art.locator('[data-occasion]')).toHaveCount(0)
  await page.clock.setFixedTime(new Date('2026-12-25T18:00:00Z'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(banner).toHaveAttribute('data-phase', 'dusk')
  await expect(art.locator('[data-occasion="christmas"]')).toBeVisible()
  await expect(art.locator('[data-fir="evergreen"]')).toBeVisible()
  await optionsDialog(page).getByLabel('Southern Hemisphere seasons').uncheck()
  await expect(art).toHaveAttribute('data-season', 'winter')
  if ((await art.getAttribute('data-region')) === 'thailand') {
    await optionsDialog(page).getByRole('button', { name: 'Close' }).click()
    await banner.click({ button: 'right' })
    await page.getByRole('button', { name: 'Change scenery' }).click()
  }
  await expect(art.locator('[data-fir="winter"]')).toBeVisible()
  // Check ground under the packages and the trunk in the tree's coordinate space.
  const supported = await art.evaluate((svg) => {
    const bank = svg.querySelector<SVGPathElement>('[data-occasion-bank]')!
    const tree = svg.querySelector<SVGGElement>('[data-occasion]')!
    const toBank = bank.getCTM()!.inverse().multiply(tree.getCTM()!)
    return [-33, 0, 35].every((x) => bank.isPointInFill(new DOMPoint(x, 2).matrixTransform(toBank)))
  })
  expect(supported).toBe(true)
})

test('Fold morning banner shows all landscapes without an occasion', async ({ page }) => {
  await clearState(page)
  await page.setViewportSize({ width: 555, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.clock.setFixedTime(new Date('2026-12-19T08:57:00Z'))
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  await expect(banner).toHaveAttribute('data-phase', 'dawn')
  const art = banner.locator('svg[data-place]')
  const seen = new Set<string>()
  const button = banner.getByRole('button', { name: 'Options for Daily banner' })
  for (let i = 0; i < places.length; i++) {
    if (i > 0) {
      await banner.hover()
      await button.click()
      await page.getByRole('button', { name: 'Change scenery' }).click()
      await expect(button).toHaveAttribute('aria-expanded', 'false')
    }
    await expect(art).toBeVisible()
    await expect(art.locator('[data-occasion]')).toHaveCount(0)
    const place = (await art.getAttribute('data-place'))!
    await expect(art).toHaveAttribute('data-region', regionOf(place as (typeof places)[number]))
    seen.add(place)
  }
  expect(seen).toEqual(new Set(places))
})

test('Today travel artwork follows visible journeys but ignores ticket tasks', async ({ page }) => {
  const trips = [
    ['ICE 612', 'train'],
    ['SK1234', 'travel'],
    ['Road trip', 'road'],
    ['Ferry to Oslo', 'ferry'],
    ['Travel day', 'journey'],
  ]
  await seed(
    page,
    false,
    trips.map(([title]) => title)
  )
  await page.setViewportSize({ width: 555, height: 900 })
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  await expect(
    page.locator(view).getByRole('checkbox', { name: 'Book train tickets', exact: true })
  ).toBeVisible()
  await expect(banner.locator('[data-occasion]')).toHaveCount(0)
  for (const [i, [title, motif]] of trips.entries()) {
    await page.clock.setFixedTime(new Date(`2026-12-${15 + i}T10:30:00Z`))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(banner.getByText(title)).toBeVisible()
    await expect(banner.locator(`[data-occasion="${motif}"]`)).toBeVisible()
    if (motif === 'travel') {
      const scene = banner.locator('svg[data-place]')
      const place = await scene.getAttribute('data-place')
      await expect(scene.locator('[data-terminal]')).toHaveCount(place === 'skyline' ? 1 : 0)
      const plane = (await scene.locator('[data-occasion="travel"]').boundingBox())!
      const card = (await banner.boundingBox())!
      expect(plane.x + plane.width).toBeLessThan(card.x + card.width)
      expect(plane.y + plane.height).toBeLessThan(card.y + card.height / 2)
    }
  }
  await customize(page)
  await page.getByLabel('Event-inspired artwork').uncheck()
  await expect(banner.locator('[data-occasion]')).toHaveCount(0)
  await expect(banner.getByText('Travel day')).toBeVisible()
})

test('Regional Today banners adapt trains and boats to the landscape', async ({ page }) => {
  const trips = [
    ['fuji', 'Shinkansen train', 'express', 'japan'],
    ['guilin', 'High speed train', 'express', 'china'],
    ['phangNga', 'Ferry', 'boat', 'longtail'],
  ] as const
  await clearState(page)
  const journeys = trips.map(([place, title]) => {
    const day = places
      .map((_, i) => new Date(Date.UTC(2027, 3, 1 + i)).toISOString().slice(0, 10))
      .find((d) => landscape(d).place === place)!
    return {
      id: place,
      title,
      calendarId: 'trip',
      type: 'event',
      start: day,
      end: day,
      isAllDay: true,
    }
  })
  await page.addInitScript(
    ({ key, events }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          state: {
            calendars: [
              { id: 'trip', name: 'Trip', color: '#385ecf', isVisible: true, isDefault: true },
            ],
            events,
          },
          version: 2,
        })
      )
    },
    { key: STORAGE_KEYS.calendar, events: journeys }
  )
  await page.setViewportSize({ width: 375, height: 812 })
  for (const [i, [place, , attr, value]] of trips.entries()) {
    await page.clock.setFixedTime(new Date(`${journeys[i].start}T12:00:00Z`))
    if (!i) await page.goto('/today')
    else await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(
      page.locator(
        `[data-today-card="banner"] svg[data-place="${place}"] [data-${attr}="${value}"]`
      )
    ).toBeVisible()
  }
})

async function wake(page: Page, clock: string) {
  await page.clock.setFixedTime(new Date(`2026-12-14T${clock}:00Z`))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

test('Today moves from a live meeting through departure to an evening brief', async ({ page }) => {
  await seed(page)
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  const schedule = page.locator('[data-today-card="schedule"]')
  await wake(page, '10:55')
  await expect(banner).toContainText('Ends in 20 min.')
  await expect(schedule.locator('progress')).toHaveCount(1)
  await wake(page, '12:03')
  await expect(banner).toContainText('Leave in 12 min.')
  await wake(page, '12:15')
  await expect(banner).toContainText('Time to leave')
  await wake(page, '18:30')
  await expect(banner).toContainText('Tomorrow starts at 09:15')
  await expect(schedule.getByText('Morning stand-up')).toHaveCount(0)
  await schedule.getByRole('button', { name: 'Earlier events (5)' }).click()
  await expect(schedule.getByText('Morning stand-up')).toBeVisible()
  await expect(page.locator('[data-today-card="tomorrow"]')).toContainText('1 event')
  await wake(page, '03:00')
  await expect(banner).toContainText('Up next in 6 hr.')
})

test('Today follows local daylight, polar days, lunar phases and motion preferences', async ({
  page,
}) => {
  await seed(page)
  await page.clock.setFixedTime(new Date('2026-12-14T06:00:00Z'))
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  const clouds = banner.locator('[data-motion="clouds"]')
  await expect(banner).toHaveAttribute('data-phase', 'dawn')
  await expect(clouds).not.toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(clouds).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator(view).evaluate((e) => (e.scrollTop = e.scrollHeight))
  await expect(clouds).toHaveCSS('animation-play-state', 'paused')
  await customize(page)
  await page.getByLabel('Animated scenery').uncheck()
  await expect(clouds).toHaveCSS('animation-name', 'none')
  await page.getByRole('checkbox', { name: 'Local daylight' }).check()
  const city = page.getByRole('combobox', { name: 'Local daylight' })
  await city.selectOption('Copenhagen')
  await expect(banner).toHaveAttribute('data-phase', 'night')
  await expect(banner.locator('[data-lunar-phase]')).toHaveCount(1)
  await expect(optionsDialog(page)).toContainText('Sunrise 07:')
  await city.selectOption('Tromsø')
  await expect(optionsDialog(page)).toContainText('Polar night')
  await page.clock.setFixedTime(new Date('2027-06-21T00:00:00Z'))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(banner).toHaveAttribute('data-phase', 'day')
  await expect(optionsDialog(page)).toContainText('Midnight sun')
  await page.getByLabel('Latitude').fill('96')
  await expect(optionsDialog(page)).toContainText('Enter latitude')
  await page.reload()
  await expect(banner).toHaveAttribute('data-phase', 'night')
  await expect(clouds).toHaveCSS('animation-name', 'none')
})

test('Today fits a busy Fold, exposes overlaps, preserves editor scroll and handles midnight travel', async ({
  page,
}) => {
  await seed(page)
  await page.addInitScript((key) => {
    const calendar = JSON.parse(localStorage.getItem(key)!)
    const events = calendar.state.events
    for (let i = 1; i <= 5; i++)
      events.push({ ...events[0], id: `long-${i}`, title: `Day ${i} ${'Long title '.repeat(15)}` })
    events.push({ ...events[2], id: 'overlap', title: 'Second meeting', location: 'A'.repeat(150) })
    events.push({
      ...events[2],
      id: 'late',
      title: 'Night train',
      start: '2026-12-15T00:15:00Z',
      end: '2026-12-15T02:00:00Z',
      travelDuration: 45,
    })
    events.push({ ...events[7], id: 'task1', title: 'Bring documents', dueDate: '2026-12-15' })
    localStorage.setItem(key, JSON.stringify(calendar))
  }, STORAGE_KEYS.calendar)
  await page.setViewportSize({ width: 344, height: 760 })
  await page.goto('/today')
  const today = page.locator(view),
    schedule = page.locator('[data-today-card="schedule"]'),
    banner = page.locator('[data-today-card="banner"]')
  await wake(page, '10:45')
  await expect(banner).toContainText('2 events happening now')
  await expect(schedule.locator('[data-overlap]')).toHaveCount(2)
  await schedule.getByRole('button', { name: '+3 more' }).click()
  // Browser scroll anchoring may keep the clock in view after expansion.
  await expect(schedule.getByRole('button', { name: 'Less' })).toBeVisible()
  await today.evaluate((e) => {
    e.scrollTop = e.scrollHeight
  })
  await expect(today.locator('[data-component="today-now"]')).not.toBeInViewport()
  const jump = today.getByRole('button', { name: 'Jump to now' })
  await expect(jump).toBeInViewport()
  await jump.click()
  await expect(today.locator('[data-component="today-now"]')).toBeFocused()
  await expect(jump).toHaveCount(0)
  const before = await today.evaluate((e) => e.scrollTop)
  await schedule.getByText('Second meeting').click()
  await expect(page.locator(modal)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(modal)).toBeHidden()
  await expect.poll(() => today.evaluate((e) => e.scrollTop)).toBeCloseTo(before, 0)
  for (const width of [320, 344, 490, 840, 1480]) {
    await page.setViewportSize({ width, height: 760 })
    await expect.poll(() => today.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  }
  await wake(page, '23:22')
  await expect(banner).toContainText('Leave in 8 min.')
  await expect(schedule).toContainText('Leave at 23:30')
  const tomorrow = page.locator('[data-today-card="tomorrow"]')
  await expect(tomorrow).toContainText('Today · Leave at 23:30')
  await expect(tomorrow).toContainText('1 task due')
  await expect(tomorrow).toContainText('Bring documents')
})

test('Today undo and restore work even with every card hidden', async ({ page }) => {
  await seed(page)
  await page.goto('/today')
  await page.getByRole('button', { name: 'Options for Schedule' }).click()
  await page.getByRole('button', { name: 'Hide Schedule', exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('[data-today-card="schedule"]')).toBeVisible()
  const today = page.locator(view)
  await customize(page)
  for (const label of ['Daily banner', 'Schedule', 'Tasks', 'Journal', 'Tomorrow preview'])
    await optionsDialog(page).getByRole('checkbox', { name: label, exact: true }).uncheck()
  await page.keyboard.press('Escape')
  await expect(optionsDialog(page)).toBeHidden()
  await expect(today).toContainText('All cards are hidden')
  await today.getByRole('button', { name: 'Restore cards' }).click()
  await expect(today.locator('[data-today-card]')).toHaveCount(5)
})

test('all-day only dates highlight the visible celebration and respect hiding it', async ({
  page,
}) => {
  await seed(page, true)
  await page.addInitScript((key) => {
    const calendar = JSON.parse(localStorage.getItem(key)!)
    calendar.state.events = calendar.state.events.slice(0, 1)
    localStorage.setItem(key, JSON.stringify(calendar))
  }, STORAGE_KEYS.calendar)
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  await expect(banner.getByRole('button', { name: /All day.*Birthday picnic/i })).toBeVisible()
  await page.getByRole('button', { name: 'Options for Schedule' }).click()
  await page.getByRole('button', { name: 'Hide All-day events' }).click()
  await expect(banner).toContainText('No events today')
  await expect(banner.locator('[data-occasion]')).toHaveCount(0)
})

test('Customize Today opens from the card menu and restores focus without moving the page', async ({
  page,
}) => {
  await seed(page)
  await page.setViewportSize({ width: 320, height: 610 })
  await page.goto('/today')
  const button = page.getByRole('button', { name: 'Options for Schedule' })
  const dialog = optionsDialog(page)
  const today = page.locator(view)
  await expect(button).toBeInViewport()
  await today.evaluate((e) => {
    e.scrollTop = 120
  })
  await button.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Customize Today', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('c')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await dialog.getByRole('checkbox', { name: 'Local daylight' }).check()
  await dialog.getByRole('combobox').selectOption('Copenhagen')
  expect(
    await dialog
      .locator('[data-component="today-options"]')
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBe(0)
  await dialog.getByRole('button', { name: 'Disable Today' }).scrollIntoViewIfNeeded()
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button).toBeFocused()
  expect(await today.evaluate((e) => e.scrollTop)).toBe(120)
  await expect(today.locator('details')).toHaveCount(0)
})

test('Today keeps the divider on mobile only and aligns the desktop banner with the sidebar', async ({
  page,
}) => {
  await seed(page)
  await page.setViewportSize({ width: 1180, height: 800 })
  await page.goto('/today')
  const header = page.locator('[data-component="header"]')
  const banner = page.locator('[data-today-card="banner"]')
  await expect(banner).toBeVisible()
  await expect(header).toHaveCSS('border-bottom-width', '0px')
  await expect(header.getByRole('button', { name: 'Customize Today' })).toHaveCount(0)
  await expect(banner.locator('time')).toHaveText('10:10')
  await expect
    .poll(async () => (await banner.boundingBox())!.y - (await page.locator(view).boundingBox())!.y)
    .toBeCloseTo(1, 0)
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(header).toHaveCSS('border-bottom-width', '1px')
  await expect
    .poll(async () => (await banner.boundingBox())!.y - (await page.locator(view).boundingBox())!.y)
    .toBeCloseTo(14, 0)
})

test('Concert artwork keeps the guitar and amp on shore in phone and desktop crops', async ({
  page,
}) => {
  await seed(page, false, ['Concert'])
  await page.clock.setFixedTime(new Date('2026-12-15T10:30:00Z'))
  await page.goto('/today')
  const banner = page.locator('[data-today-card="banner"]')
  const instrument = banner.locator('[data-occasion="music"] [data-instrument="guitar"]')
  await expect(instrument).toBeVisible()
  for (const [width, hour] of [
    [320, 10],
    [1440, 22],
  ]) {
    await page.setViewportSize({ width, height: 812 })
    await page.clock.setFixedTime(new Date(`2026-12-15T${hour}:30:00Z`))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(banner).toHaveAttribute('data-phase', hour === 10 ? 'day' : 'night')
    const card = (await banner.boundingBox())!
    const box = (await instrument.boundingBox())!
    expect(box.x).toBeGreaterThan(card.x + card.width * 0.56)
    expect(box.x + box.width).toBeLessThan(card.x + card.width)
    expect(box.y + box.height).toBeLessThan(card.y + card.height)
    expect(
      await instrument.evaluate((el) => {
        const bank = el.closest('svg')!.querySelector<SVGPathElement>('[data-occasion-bank]')!
        const matrix = bank
          .getCTM()!
          .inverse()
          .multiply((el as SVGGElement).getCTM()!)
        return [-19, 5, 34].every((x) =>
          bank.isPointInFill(new DOMPoint(x, 2).matrixTransform(matrix))
        )
      })
    ).toBe(true)
  }
  await customize(page)
  await optionsDialog(page).getByLabel('Event-inspired artwork').uncheck()
  await expect(instrument).toHaveCount(0)
})

test('multi-day repeats block free time and an edited repeat never clashes with itself', async ({ page }) => {
  await seed(page)
  await page.addInitScript((key) => {
    const data = JSON.parse(localStorage.getItem(key)!)
    const base = { type: 'event', calendarId: 'work', isAllDay: false, rruleString: 'FREQ=WEEKLY' }
    data.state.events = [
      { ...base, id: 'conference', title: 'Conference', start: '2026-12-05T12:00:00Z', end: '2026-12-07T14:00:00Z' },
      { ...base, id: 'class', title: 'Violin class', start: '2026-12-07T15:00:00Z', end: '2026-12-07T16:00:00Z' },
    ]
    localStorage.setItem(key, JSON.stringify(data))
  }, STORAGE_KEYS.calendar)
  await page.goto('/today')
  const today = page.locator(view)
  await expect(today.getByText('Conference', { exact: true }).first()).toBeVisible()
  await expect(today.getByRole('button', { name: /1h free · 14:00 – 15:00/ })).toBeVisible()
  await today.getByRole('button', { name: /Violin class/ }).first().click()
  const editor = page.locator(modal)
  await expect(editor.getByLabel('Start time')).toHaveValue('15:00')
  await expect(editor.locator(warning)).toHaveCount(0)
  await editor.getByLabel('Start time').fill('13:30')
  await editor.getByLabel('Start time').blur()
  await expect(editor.locator(warning)).toContainText('Conference')
})
