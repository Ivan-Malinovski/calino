import { test, expect, type Page } from '@playwright/test'
import { clearState } from './fixtures/localstorage'

function localDate(offset = 0): string {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * A day to move items to. The agenda only renders the month being viewed, so
 * on the last day of a month "tomorrow" is not on the page at all; use the
 * day before instead. That day already holds the seeded UTC-instant task
 * ("Agenda dragged task") in most time zones, which is why `dragToDate` drops
 * on the top edge of a day's zone: the middle of it can be a task row, and a
 * drop there would make a subtask instead of moving the day.
 */
function otherDate(): string {
  const tomorrow = localDate(1)
  return tomorrow.slice(0, 7) === localDate().slice(0, 7) ? tomorrow : localDate(-1)
}

async function seedAgendaItems(page: Page, today = localDate()): Promise<void> {
  await page.addInitScript(
    ({ calendarKey, today }: { calendarKey: string; today: string }) => {
      try {
        if (sessionStorage.getItem('__calino_test_agenda_items')) return
        sessionStorage.setItem('__calino_test_agenda_items', '1')
        const raw = localStorage.getItem(calendarKey)
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 2 }
        parsed.state = {
          ...(parsed.state ?? {}),
          categories: [{ id: 'agenda-cat', name: 'Focus', color: '#3b82f6' }],
          events: [
            ...(parsed.state?.events ?? []),
            {
              id: 'agenda-event',
              title: 'Agenda event',
              type: 'event',
              start: `${today}T09:00:00`,
              end: `${today}T10:00:00`,
              isAllDay: false,
              calendarId: 'default',
              categories: ['Focus'],
            },
            {
              // Stored before its parent, so the day's start-time sort puts it
              // first; the agenda has to move it under the parent regardless.
              id: 'agenda-early-child',
              title: 'Agenda early child',
              type: 'task',
              start: `${today}T00:00:00`,
              end: `${today}T00:00:00`,
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              parentTaskId: 'agenda-late-parent',
              completed: false,
            },
            {
              id: 'agenda-late-parent',
              title: 'Agenda late parent',
              type: 'task',
              start: `${today}T00:00:00`,
              end: `${today}T00:00:00`,
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              completed: false,
            },
            {
              id: 'agenda-parent',
              title: 'Agenda parent',
              type: 'task',
              start: `${today}T00:00:00`,
              end: `${today}T00:00:00`,
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              completed: false,
            },
            {
              id: 'agenda-child',
              title: 'Agenda subtask',
              type: 'task',
              start: `${today}T00:00:00`,
              end: `${today}T00:00:00`,
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              parentTaskId: 'agenda-parent',
              completed: false,
            },
            {
              id: 'agenda-task',
              title: 'Agenda task',
              type: 'task',
              start: `${today}T00:00:00`,
              end: `${today}T00:00:00`,
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              completed: false,
              categories: ['Focus'],
            },
            {
              // A date-only task after a drag: the handlers rewrite `start` as
              // a UTC instant (this is local midnight for UTC+10) while
              // `dueDate` and `isAllDay` stay as the form saved them.
              id: 'agenda-dragged',
              title: 'Agenda dragged task',
              type: 'task',
              start: new Date(`${today}T00:00:00+10:00`).toISOString(),
              end: new Date(`${today}T23:59:59+10:00`).toISOString(),
              dueDate: today,
              isAllDay: true,
              calendarId: 'default',
              completed: false,
            },
            {
              id: 'agenda-timed',
              title: 'Agenda timed task',
              type: 'task',
              start: `${today}T15:30:00`,
              end: `${today}T15:30:00`,
              dueDate: `${today}T15:30:00`,
              isAllDay: false,
              calendarId: 'default',
              completed: false,
            },
          ],
        }
        localStorage.setItem(calendarKey, JSON.stringify(parsed))
      } catch {
        /* noop */
      }
    },
    { calendarKey: 'calino-storage', today }
  )
}

async function dragToDate(page: Page, title: string, date: string): Promise<void> {
  const source = page
    .locator('[data-component="agenda-task"], [data-component="agenda-event"]')
    .filter({ hasText: title })
    .first()
  await expect(source).toBeVisible()
  const target = page.locator(`[data-component="agenda-day-drop-zone"][data-date="${date}"]`)
  await expect(target).toBeVisible()

  const sourceBox = await source.boundingBox()
  const targetBox = await target.boundingBox()
  if (!sourceBox || !targetBox) throw new Error('could not locate agenda drag source and target')

  const sourceX = sourceBox.x + sourceBox.width / 2
  const sourceY = sourceBox.y + sourceBox.height / 2
  const targetX = targetBox.x + targetBox.width / 2
  const targetY = targetBox.y + Math.min(targetBox.height / 2, 12)
  await page.mouse.move(sourceX, sourceY)
  await page.mouse.down()
  await page.mouse.move(sourceX + 12, sourceY, { steps: 3 })
  await page.mouse.move(targetX, targetY, { steps: 12 })
  await page.mouse.up()
}

async function dragTaskToTask(
  page: Page,
  sourceTitle: string,
  targetTitle: string,
  onTarget?: () => Promise<void>
): Promise<void> {
  const source = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: sourceTitle })
    .first()
  const target = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: targetTitle })
    .first()
  await expect(source).toBeVisible()
  await expect(target).toBeVisible()

  const sourceBox = await source.boundingBox()
  const targetBox = await target.boundingBox()
  if (!sourceBox || !targetBox)
    throw new Error('could not locate agenda task drag source and target')

  const sourceX = sourceBox.x + sourceBox.width / 2
  const sourceY = sourceBox.y + sourceBox.height / 2
  const targetX = targetBox.x + targetBox.width / 2
  const targetY = targetBox.y + targetBox.height / 2
  await page.mouse.move(sourceX, sourceY)
  await page.mouse.down()
  await page.mouse.move(sourceX + 12, sourceY, { steps: 3 })
  await page.mouse.move(targetX, targetY, { steps: 12 })
  await onTarget?.()
  await page.mouse.up()
}

test('agenda indents subtasks and moves tasks and events between days', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const today = localDate()
  const otherDay = otherDate()
  const parentBody = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Agenda parent' })
    .locator('[data-task-depth]')
  const childBody = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Agenda subtask' })
    .locator('[data-task-depth]')
  await expect(parentBody).toHaveAttribute('data-task-depth', '0')
  await expect(childBody).toHaveAttribute('data-task-depth', '1')
  const parentBox = await parentBody.boundingBox()
  const childBox = await childBody.boundingBox()
  expect(childBox?.x).toBeGreaterThan(parentBox?.x ?? 0)

  const parentTask = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Agenda parent' })
    .first()
  await dragTaskToTask(page, 'Agenda task', 'Agenda parent', async () => {
    // The label rides on the dragged card; the row underneath is highlighted.
    await expect(page.locator('[data-component="agenda-drag-overlay"]')).toContainText(
      'Make subtask'
    )
    await expect(parentTask).toHaveAttribute('data-drop-state', 'make-subtask')
  })
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const events =
          JSON.parse((await window.readStored('calino-storage')) ?? '{}').state?.events ?? []
        return events.find((event: { id: string }) => event.id === 'agenda-task')?.parentTaskId
      })
    )
    .toBe('agenda-parent')

  await dragToDate(page, 'Agenda event', otherDay)
  await dragToDate(page, 'Agenda task', otherDay)

  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const events =
          JSON.parse((await window.readStored('calino-storage')) ?? '{}').state?.events ?? []
        return events
          .filter(
            (event: { id: string }) => event.id === 'agenda-event' || event.id === 'agenda-task'
          )
          .map((event: { id: string; start: string; dueDate?: string; parentTaskId?: string }) =>
            event.id === 'agenda-event'
              ? { id: event.id, start: event.start.slice(0, 10) }
              : { id: event.id, dueDate: event.dueDate, parentTaskId: event.parentTaskId }
          )
          .sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id))
      })
    )
    .toEqual([
      { id: 'agenda-event', start: otherDay },
      { id: 'agenda-task', dueDate: otherDay, parentTaskId: undefined },
    ])

  await expect(page.locator(`[data-date="${today}"]`)).toBeVisible()

  const agendaEvent = page
    .locator('[data-component="agenda-event"]')
    .filter({ hasText: 'Agenda event' })
    .first()
  await agendaEvent.hover()
  await expect
    .poll(() =>
      agendaEvent.evaluate((element) => getComputedStyle(element.parentElement as Element).overflow)
    )
    .toBe('visible')
})

test('agenda lists a subtask under its parent even when it sorts first', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const today = localDate()
  const day = page.locator(`[data-date="${today}"]`)
  await expect(day).toBeVisible()

  const titles = await day
    .locator('[data-component="agenda-task"] [class*="agendaTaskTitle"]')
    .allTextContents()
  const parentAt = titles.indexOf('Agenda late parent')
  expect(parentAt).toBeGreaterThanOrEqual(0)
  expect(titles[parentAt + 1]).toBe('Agenda early child')
  await expect(
    day
      .locator('[data-component="agenda-task"]')
      .filter({ hasText: 'Agenda early child' })
      .locator('[data-task-depth]')
  ).toHaveAttribute('data-task-depth', '1')
})

test('agenda shows absent parent chains above their indented subtasks', async ({ page }) => {
  await clearState(page)
  const today = localDate()
  const otherDay = otherDate()
  await page.addInitScript(
    ({ today, otherDay }) => {
      localStorage.setItem(
        'calino-storage',
        JSON.stringify({
          state: {
            currentDate: today,
            calendars: [
              {
                id: 'default',
                name: 'Offline calendar',
                color: '#4285F4',
                isVisible: true,
                isDefault: true,
                showTasksInViews: true,
              },
            ],
            events: [
              {
                id: 'sibling-parent',
                title: 'Prepare conference talk',
                type: 'task',
                start: `${otherDay}T00:00:00`,
                end: `${otherDay}T00:00:00`,
                dueDate: otherDay,
                isAllDay: true,
                calendarId: 'default',
                completed: false,
              },
              ...['Finish slide illustrations', 'Send deck to organiser'].map((title, index) => ({
                id: `sibling-${index}`,
                title,
                type: 'task',
                start: `${today}T00:00:00`,
                end: `${today}T00:00:00`,
                dueDate: today,
                isAllDay: true,
                calendarId: 'default',
                completed: false,
                parentTaskId: 'sibling-parent',
              })),
              {
                id: 'nested-root',
                title: 'Publish release',
                type: 'task',
                start: `${otherDay}T00:00:00`,
                end: `${otherDay}T00:00:00`,
                dueDate: otherDay,
                isAllDay: true,
                calendarId: 'default',
                completed: false,
              },
              {
                id: 'nested-parent',
                title: 'Prepare screenshots',
                type: 'task',
                start: `${otherDay}T00:00:00`,
                end: `${otherDay}T00:00:00`,
                dueDate: otherDay,
                isAllDay: true,
                calendarId: 'default',
                completed: false,
                parentTaskId: 'nested-root',
              },
              {
                id: 'nested-leaf',
                title: 'Crop mobile screenshot',
                type: 'task',
                start: `${today}T00:00:00`,
                end: `${today}T00:00:00`,
                dueDate: today,
                isAllDay: true,
                calendarId: 'default',
                completed: false,
                parentTaskId: 'nested-parent',
              },
            ],
          },
          version: 1,
        })
      )
    },
    { today, otherDay }
  )

  await page.goto('/agenda')
  const day = page.locator(`[data-date="${today}"]`)
  const siblingContext = day
    .locator('[data-component="task-parent-context"]')
    .filter({ hasText: 'Prepare conference talk' })
  await expect(siblingContext).toHaveCount(1)
  await expect(siblingContext).not.toContainText('↳')

  for (const title of ['Finish slide illustrations', 'Send deck to organiser']) {
    const card = day.locator('[data-component="agenda-task"]').filter({ hasText: title })
    await expect(card).toBeVisible()
    expect((await card.boundingBox())?.x).toBeGreaterThan(
      (await siblingContext.boundingBox())?.x ?? 0
    )
  }

  const siblingGroups = day.locator('[data-orphan-position]')
  await expect(siblingGroups).toHaveCount(3)
  for (const position of ['first', 'last']) {
    const connector = day.locator(`[data-orphan-position="${position}"]`)
    await expect(connector).toHaveCSS('--orphan-context-height', '27px')
    expect(
      await connector.evaluate((element) => getComputedStyle(element, '::after').height)
    ).not.toBe('0px')
  }
  const lastSiblingGroup = day.locator('[data-orphan-position="last"]')
  const lastSiblingCard = lastSiblingGroup.locator('[data-component="agenda-task"]')
  const [branchTop, cardBox] = await Promise.all([
    lastSiblingGroup.evaluate((element) => {
      const groupTop = element.getBoundingClientRect().top
      const branchOffset = Number.parseFloat(getComputedStyle(element, '::after').height)
      return groupTop + branchOffset
    }),
    lastSiblingCard.boundingBox(),
  ])
  expect(branchTop).toBeCloseTo((cardBox?.y ?? 0) + (cardBox?.height ?? 0) / 2, 0)

  const nestedContext = day
    .locator('[data-component="task-parent-context"]')
    .filter({ hasText: 'Publish release' })
  await expect(nestedContext).toContainText('Prepare screenshots')
  const leaf = day
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Crop mobile screenshot' })
  await expect(leaf.locator('[data-task-depth]')).toHaveAttribute('data-task-depth', '2')

  const remoteParent = page
    .locator(`[data-date="${otherDay}"]`)
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Prepare conference talk' })
  await expect(remoteParent.locator('[data-component="task-collapse-toggle"]')).toHaveCount(0)
  await remoteParent.locator('[data-component="task-subtasks-popup-trigger"]').click()
  const popup = page.locator('[data-component="day-events-popup"]')
  await expect(popup).toHaveAccessibleName('Subtasks for Prepare conference talk')
  await expect(popup).toContainText('Finish slide illustrations')
  await expect(popup).toContainText('Send deck to organiser')
})

test('agenda colours a task row by its category like an event row', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const today = localDate()
  await expect(page.locator(`[data-date="${today}"]`)).toBeVisible()

  // The bar is each row's first child; both rows are in the "Focus" category.
  const eventBar = page
    .locator('[data-component="agenda-event"]')
    .filter({ hasText: 'Agenda event' })
    .locator('> div')
    .first()
  const taskBar = page
    .locator('[data-component="agenda-task"]')
    .filter({ hasText: 'Agenda task' })
    .locator('> div')
    .first()
  await expect(eventBar).toHaveCSS('background-color', 'rgb(59, 130, 246)')
  await expect(taskBar).toHaveCSS('background-color', 'rgb(59, 130, 246)')
})

test('agenda uses a compact Tasks-style completion checkbox', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const task = page.locator('[data-component="agenda-task"]').filter({ hasText: 'Agenda task' })
  const checkbox = task.getByRole('checkbox')

  await expect(checkbox).toHaveAccessibleName('Mark "Agenda task" as complete')
  await expect(checkbox).toHaveCSS('width', '10px')
  await expect(checkbox).toHaveCSS('height', '10px')
  await expect(checkbox).toHaveCSS('border-radius', '50%')
  await expect(checkbox.locator('svg')).toHaveCSS('opacity', '0')

  await checkbox.click()
  await expect(checkbox).toHaveAttribute('aria-checked', 'true')
  await expect(checkbox).toHaveAccessibleName('Mark "Agenda task" as incomplete')
  await expect(checkbox).toHaveCSS('background-color', 'rgb(59, 130, 246)')
  await expect(checkbox.locator('svg')).toHaveCSS('opacity', '1')
})

test("agenda reads a task's due time from dueDate, not from start", async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const today = localDate()
  await expect(page.locator(`[data-date="${today}"]`)).toBeVisible()

  const taskTime = (title: string) =>
    page
      .locator('[data-component="agenda-task"]')
      .filter({ hasText: title })
      .locator('[class*="agendaTaskTime"]')

  // Date-only stays "Due" however `start` has been rewritten.
  await expect(taskTime('Agenda dragged task')).toHaveText('Due')
  await expect(taskTime('Agenda task')).toHaveText('Due')
  // A real due time still shows.
  await expect(taskTime('Agenda timed task')).toHaveText(/3:30|15:30/)
})

test('agenda collapses consecutive empty dates into a free-range row', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')

  const freeRanges = page.locator('[data-component="agenda-free-range"]')
  await expect(freeRanges.first()).toContainText(/free$/)
  await expect.poll(() => freeRanges.count()).toBeGreaterThan(0)
})

test('add from a free range opens the chosen date', async ({ page }) => {
  await clearState(page)
  await seedAgendaItems(page)
  await page.goto('/agenda')
  const range = page.locator('[data-component="agenda-free-range"]').first()
  await range.click()
  const dates = page.locator('[data-component="agenda-free-add"]')
  await expect(dates.first()).toBeVisible()
  await expect(range).toContainText(`${await dates.count()} days free`)
  const chosen = dates.nth(1)
  const iso = await chosen.getAttribute('data-add-date')
  await chosen.click()
  await expect(page.locator('[data-component="event-start-date"]')).toHaveValue(
    iso!.split('-').reverse().join('/')
  )
})

test('add from an empty day opens its date', async ({ page }) => {
  await clearState(page)
  await page.clock.setFixedTime(new Date(2026, 1, 12, 12))
  await seedAgendaItems(page, '2026-02-13')
  await page.goto('/agenda')
  await page.locator('[data-component="agenda-day-add"][data-add-date="2026-02-12"]').click()
  await expect(page.locator('[data-component="event-start-date"]')).toHaveValue('12/02/2026')
})

test('add from an empty month follows navigation instead of using today', async ({ page }) => {
  await clearState(page)
  await page.clock.setFixedTime(new Date(2026, 1, 12, 12))
  await page.goto('/agenda')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.locator('[data-component="agenda-empty-add"]').click()
  await expect(page.locator('[data-component="event-start-date"]')).toHaveValue('12/03/2026')
})
