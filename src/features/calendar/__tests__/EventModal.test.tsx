import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, fireEvent, waitFor, within } from '@testing-library/react'
import { render } from '@/test/caldavRender'
import { EventModal } from '../components/EventModal'
import { useCalendarStore } from '@/store/calendarStore'
import * as rawIcsStore from '@/lib/rawIcsStore'
import type { CalendarEvent } from '@/types'

describe('EventModal', () => {
  beforeEach(() => {
    const store = useCalendarStore.getState()
    store.events.forEach((e) => store.deleteEvent(e.id))
    store.calendars.forEach((c) => store.deleteCalendar(c.id))
    store.categories.forEach((c) => store.deleteCategory(c.id))
    store.addCalendar({
      id: 'default',
      name: 'Default Calendar',
      color: '#4285F4',
      isVisible: true,
      isDefault: true,
      showTasksInViews: true,
    })
    store.closeModal()
  })

  it('does not render when modal is closed', () => {
    render(<EventModal />)
    expect(screen.queryByPlaceholderText('Event title')).not.toBeInTheDocument()
  })

  it('renders title input in header when creating new event', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.getByPlaceholderText('Event title')).toBeInTheDocument()
  })

  it('renders title input with event title when editing', () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'edit-test',
      calendarId: 'default',
      title: 'Existing Event',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T11:00:00',
      isAllDay: false,
    })
    store.openModal(undefined, undefined, 'edit-test')

    render(<EventModal />)
    expect(screen.getByPlaceholderText('Event title')).toHaveValue('Existing Event')
  })

  it('shows delete button when editing', () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'edit-test',
      calendarId: 'default',
      title: 'Existing Event',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T11:00:00',
      isAllDay: false,
    })
    store.openModal(undefined, undefined, 'edit-test')

    render(<EventModal />)
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument()
  })

  it('lists direct subtasks when editing a parent task', () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'parent',
      calendarId: 'default',
      title: 'Parent task',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T10:00:00',
      isAllDay: false,
      type: 'task',
    })
    store.addEvent({
      id: 'child',
      calendarId: 'default',
      title: 'Child task',
      parentTaskId: 'parent',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T10:00:00',
      isAllDay: false,
      type: 'task',
    })
    store.addEvent({
      id: 'grandchild',
      calendarId: 'default',
      title: 'Grandchild task',
      parentTaskId: 'child',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T10:00:00',
      isAllDay: false,
      type: 'task',
    })
    store.openModal(undefined, undefined, 'parent', 'task')

    render(<EventModal />)

    expect(screen.getByText('Subtasks')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Child task' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grandchild task' })).toBeInTheDocument()
    expect(
      screen
        .getByRole('button', { name: 'Grandchild task' })
        .closest('[data-component="subtask-row"]')
    ).toHaveAttribute('data-task-depth', '1')
  })

  it('completes a subtask inline without opening its editor', async () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'parent',
      calendarId: 'default',
      title: 'Parent task',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T10:00:00',
      isAllDay: false,
      type: 'task',
    })
    store.addEvent({
      id: 'child',
      calendarId: 'default',
      title: 'Child task',
      parentTaskId: 'parent',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T10:00:00',
      isAllDay: false,
      type: 'task',
      completed: false,
    })
    store.openModal(undefined, undefined, 'parent', 'task')

    render(<EventModal />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark "Child task" as complete' }))

    await waitFor(() => {
      expect(
        useCalendarStore.getState().events.find((event) => event.id === 'child')?.completed
      ).toBe(true)
    })
    expect(useCalendarStore.getState().isModalOpen).toBe(true)
  })

  it('does not show delete button when creating', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
  })

  it('shows all-day checkbox', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.getByRole('checkbox', { name: /all day/i })).toBeInTheDocument()
  })

  it('shows recurrence dropdown after enabling Recurring', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    fireEvent.click(screen.getByLabelText('Recurring'))
    expect(screen.getByLabelText('Repeat')).toBeInTheDocument()
  })

  it('renders title input', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.getByPlaceholderText('Event title')).toBeInTheDocument()
  })

  it('renders location input', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.getByLabelText('Location')).toBeInTheDocument()
  })

  it('exposes advanced options as an accessible disclosure', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)

    const toggle = screen.getByRole('button', { name: 'Details' })
    const advanced = document.querySelector('[data-component="event-advanced-options"]')
    expect(advanced).not.toBeNull()

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAttribute('aria-controls', advanced?.id)
    expect(advanced).toHaveAttribute('aria-hidden', 'true')
    expect(advanced).toHaveAttribute('inert')

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(advanced).toHaveAttribute('aria-hidden', 'false')
    expect(advanced).not.toHaveAttribute('inert')
  })

  it('labels the description removal action', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    fireEvent.click(screen.getByRole('button', { name: /add description/i }))

    const remove = screen.getByRole('button', { name: 'Remove description' })
    expect(remove).toBeInTheDocument()

    fireEvent.click(remove)
    expect(screen.queryByPlaceholderText('Add description...')).not.toBeInTheDocument()
  })

  it('shows only calendars that support events when creating an event', () => {
    const store = useCalendarStore.getState()
    store.addCalendar({
      id: 'tasks-only',
      name: 'Tasks only',
      color: '#FF0000',
      isVisible: true,
      isDefault: false,
      showTasksInViews: true,
      supportedComponents: ['VTODO'],
    })
    store.openModal()

    render(<EventModal />)

    const calendarSelect = screen
      .getByRole('dialog')
      .querySelector('[data-component="event-calendar-select"]')
    expect(calendarSelect).not.toBeNull()
    expect(calendarSelect).toHaveTextContent('Default Calendar')
    expect(calendarSelect).not.toHaveTextContent('Tasks only')
  })

  it('shows only calendars that support tasks when creating a task', () => {
    const store = useCalendarStore.getState()
    store.updateCalendar('default', { supportedComponents: ['VEVENT'] })
    store.addCalendar({
      id: 'tasks-only',
      name: 'Tasks only',
      color: '#FF0000',
      isVisible: true,
      isDefault: false,
      showTasksInViews: true,
      supportedComponents: ['VTODO'],
    })
    store.openModal(undefined, undefined, undefined, 'task')

    render(<EventModal />)

    const calendarSelect = screen
      .getByRole('dialog')
      .querySelector('[data-component="event-calendar-select"]')
    expect(calendarSelect).not.toBeNull()
    expect(calendarSelect).toHaveTextContent('Tasks only')
    expect(calendarSelect).not.toHaveTextContent('Default Calendar')
  })

  it('defaults a new task to a due time of 09:00', () => {
    const store = useCalendarStore.getState()
    store.openModal(undefined, undefined, undefined, 'task')

    render(<EventModal />)

    expect(screen.getByLabelText('Due time')).toHaveValue('09:00')
  })

  it('uses the clicked hour for a task created from a time slot', () => {
    const store = useCalendarStore.getState()
    store.openModal('2027-03-27T14:00', undefined, undefined, 'task')

    render(<EventModal />)

    expect(screen.getByLabelText('Due date')).toHaveValue('27/03/2027')
    expect(screen.getByLabelText('Due time')).toHaveValue('14:00')
  })

  it('keeps a week-scoped task all-day', () => {
    const store = useCalendarStore.getState()
    store.openModal(
      '2027-04-04',
      undefined,
      undefined,
      'task',
      undefined,
      undefined,
      undefined,
      '2027-03-29'
    )

    render(<EventModal />)

    expect(screen.queryByLabelText('Due time')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Due date')).toBeInTheDocument()
  })

  it('renders description textarea', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    fireEvent.click(screen.getByRole('button', { name: /add description/i }))
    expect(screen.getByPlaceholderText('Add description...')).toBeInTheDocument()
  })

  it('renders cancel and create buttons', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /create/i })).toBeInTheDocument()
  })

  it('loads event data when clicking recurring event instance', () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'recurring-event',
      calendarId: 'default',
      title: 'Weekly Meeting',
      description: 'Original description',
      start: '2024-03-01T10:00:00',
      end: '2024-03-01T11:00:00',
      isAllDay: false,
      recurrence: { frequency: 'weekly', interval: 1 },
    })
    store.openModal(undefined, undefined, 'recurring-event-2024-03-08T10:00:00.000Z')

    render(<EventModal />)

    expect(screen.getByPlaceholderText('Event title')).toHaveValue('Weekly Meeting')
    expect(screen.getByPlaceholderText('Add description...')).toHaveValue('Original description')
  })

  it('does not create event with empty title', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)

    const titleInput = screen.getByPlaceholderText('Event title')
    fireEvent.change(titleInput, { target: { value: '' } })

    const createButton = screen.getByRole('button', { name: /create/i })
    expect(createButton).toBeDisabled()
  })

  it('does not create event with whitespace-only title', () => {
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)

    const titleInput = screen.getByPlaceholderText('Event title')
    fireEvent.change(titleInput, { target: { value: '   ' } })

    const createButton = screen.getByRole('button', { name: /create/i })
    expect(createButton).toBeDisabled()
  })

  it('does not create duplicate event when Create is double-clicked rapidly', async () => {
    // Regression: clicking Save while a CalDAV sync is in flight used to create
    // one event per click because `saveEvent` awaited the network round-trip
    // before calling `closeModal()` and the button stayed enabled the whole
    // time.  The save is now synchronous up to the close, but a click already
    // queued in the same tick still has to be dropped — that is the latched
    // `isSavingRef` guard's job.
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)

    fireEvent.change(screen.getByPlaceholderText('Event title'), {
      target: { value: 'Rapid Click Test' },
    })

    const createButton = screen.getByRole('button', { name: /create/i })
    // Three synchronous clicks (user mash) — only one event must result.
    fireEvent.click(createButton)
    fireEvent.click(createButton)
    fireEvent.click(createButton)

    await waitFor(() => {
      const events = useCalendarStore.getState().events
      expect(events.some((e) => e.title === 'Rapid Click Test')).toBe(true)
    })

    // Allow the in-flight CalDAV await (and any pending microtasks) to settle
    // before counting, so the guard isn't masking a duplicate that arrives on
    // a later tick.
    await new Promise((resolve) => setTimeout(resolve, 50))

    const matching = useCalendarStore
      .getState()
      .events.filter((e) => e.title === 'Rapid Click Test')
    expect(matching).toHaveLength(1)
  })

  it('closes on the click that saves, without an in-flight Saving state', () => {
    // The modal used to hold itself open behind a disabled "Saving…" spinner
    // for the whole CalDAV round trip. It now applies the change locally and
    // closes on the same tick — the server write is carried by the global
    // progress pill — so there is never a "Saving…" button to find.
    const store = useCalendarStore.getState()
    store.openModal()

    render(<EventModal />)

    fireEvent.change(screen.getByPlaceholderText('Event title'), {
      target: { value: 'Instant Close Test' },
    })

    fireEvent.click(screen.getByRole('button', { name: /create/i }))

    // No await anywhere above: both the store write and the close are done by
    // the time the click handler returns.
    expect(useCalendarStore.getState().isModalOpen).toBe(false)
    expect(useCalendarStore.getState().events.some((e) => e.title === 'Instant Close Test')).toBe(
      true
    )
    expect(screen.queryByRole('button', { name: /saving/i })).not.toBeInTheDocument()
  })

  describe('hasChanges with recurrence', () => {
    it('shows recurrence controls when toggling Recurring on a non-recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'non-recurring',
        calendarId: 'default',
        title: 'Plain Event',
        start: '2024-03-15T10:00:00',
        end: '2024-03-15T11:00:00',
        isAllDay: false,
      })
      store.openModal(undefined, undefined, 'non-recurring')

      render(<EventModal />)

      // Recurrence controls should not be visible initially
      expect(screen.queryByLabelText('Repeat')).not.toBeInTheDocument()

      // Toggle Recurring on — this also opens the Details panel
      fireEvent.click(screen.getByLabelText('Recurring'))

      // Recurrence controls should now be visible
      expect(screen.getByLabelText('Repeat')).toBeInTheDocument()
    })

    it('pre-populates recurrence data when editing a recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'recurring-prepop',
        calendarId: 'default',
        title: 'Weekly Meeting',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 2 },
      })
      store.openModal(undefined, undefined, 'recurring-prepop')

      render(<EventModal />)

      // Recurring checkbox should be checked
      expect(screen.getByLabelText('Recurring')).toBeChecked()

      // Click Details to open the recurrence panel
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))

      // The recurrence select should show weekly
      expect(screen.getByLabelText('Repeat')).toHaveValue('weekly')
    })

    it('does not show RecurrenceDialog when submitting unchanged recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'recurring-unchanged',
        calendarId: 'default',
        title: 'Unchanged Meeting',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1, endDate: '2024-04-01T23:59:59' },
      })
      store.openModal(undefined, undefined, 'recurring-unchanged')

      render(<EventModal />)

      // Click Save without any changes
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      // RecurrenceDialog should NOT appear (hasChanges is false)
      expect(screen.queryByText('Edit recurring event')).not.toBeInTheDocument()
    })

    it('shows RecurrenceDialog when changing interval on recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'recurring-change-interval',
        calendarId: 'default',
        title: 'Interval Meeting',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
      })
      store.openModal(undefined, undefined, 'recurring-change-interval')

      render(<EventModal />)

      // Click Details to open recurrence controls
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))

      // Change interval from 1 to 2
      const intervalInput = screen.getByLabelText('Repeat interval')
      fireEvent.change(intervalInput, { target: { value: '2' } })

      // Click Save
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      // RecurrenceDialog should appear (hasChanges is true and it is a recurring event)
      expect(screen.getByText('Edit recurring event')).toBeInTheDocument()
    })

    it('shows RecurrenceDialog when toggling recurring off on a recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'recurring-toggle-off',
        calendarId: 'default',
        title: 'Toggle Off Meeting',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
      })
      store.openModal(undefined, undefined, 'recurring-toggle-off')

      render(<EventModal />)

      // Toggle recurring off
      fireEvent.click(screen.getByLabelText('Recurring'))

      // Click Save
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      // RecurrenceDialog should appear (recurring changed from true to false)
      expect(screen.getByText('Edit recurring event')).toBeInTheDocument()
    })

    it('shows RecurrenceDialog when changing end condition on recurring event', () => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'recurring-end-cond',
        calendarId: 'default',
        title: 'End Condition Meeting',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
      })
      store.openModal(undefined, undefined, 'recurring-end-cond')

      render(<EventModal />)

      // Click Details to open recurrence controls
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))

      // Change end condition from 'never' to 'after'
      fireEvent.change(screen.getByLabelText('Ends'), {
        target: { value: 'after' },
      })

      // Click Save
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      // RecurrenceDialog should appear
      expect(screen.getByText('Edit recurring event')).toBeInTheDocument()
    })
  })

  describe('recurrence edit modes', () => {
    const seedSeries = (extra: Partial<CalendarEvent> = {}) => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'series-master',
        calendarId: 'default',
        title: 'Original Title',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
        ...extra,
      })
      // Open the 3rd occurrence (2024-03-15) as a recurring instance
      store.openModal(undefined, undefined, 'series-master-2024-03-15T10:00:00.000Z')
    }

    it('"This and following events" splits the series without touching past occurrences', async () => {
      seedSeries()
      render(<EventModal />)

      fireEvent.change(screen.getByPlaceholderText('Event title'), {
        target: { value: 'New Title' },
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /this and following events/i }))

      await waitFor(() => {
        const events = useCalendarStore.getState().events
        // Master keeps the old title and is truncated to before the split date.
        const master = events.find((e) => e.id === 'series-master')
        expect(master?.title).toBe('Original Title')
        // Timed series: the UNTIL boundary sits immediately before the clicked
        // occurrence (10:00 on 03-15), excluding it while keeping the prior one
        // (03-08). Assert the boundary rather than a timezone-fragile string.
        const endMs = new Date(master!.recurrence!.endDate!).getTime()
        expect(endMs).toBeLessThan(new Date('2024-03-15T10:00:00.000Z').getTime())
        expect(endMs).toBeGreaterThanOrEqual(new Date('2024-03-08T11:00:00.000Z').getTime())
        // A new series carries the new title and starts on the clicked occurrence.
        const newSeries = events.find((e) => e.id !== 'series-master' && e.title === 'New Title')
        expect(newSeries).toBeDefined()
        expect(newSeries?.start).toContain('2024-03-15')
        expect(newSeries?.recurrence?.frequency).toBe('weekly')
      })
    })

    it('splits a legacy cached series preserving only its master conference properties', async () => {
      const lines = [
        'CONFERENCE;LABEL=Team:https://example.com/team',
        'X-GOOGLE-CONFERENCE:https://example.com/fallback',
      ]
      const raw = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:series-master',
        'DTSTART:20240301T100000',
        'DTEND:20240301T110000',
        'RRULE:FREQ=WEEKLY',
        ...lines,
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:series-master',
        'RECURRENCE-ID:20240308T100000',
        'DTSTART:20240308T100000',
        'DTEND:20240308T110000',
        'CONFERENCE:https://example.com/other-occurrence',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n')
      const read = vi
        .spyOn(rawIcsStore, 'getRawIcs')
        .mockResolvedValue({ ics: raw, etag: 'old-version' })
      try {
        seedSeries({
          uid: 'series-master',
          resourceHref: 'https://calendar.test/series.ics',
          etag: 'old-version',
        })
        render(<EventModal />)
        fireEvent.change(screen.getByPlaceholderText('Event title'), {
          target: { value: 'Legacy split' },
        })
        fireEvent.click(screen.getByRole('button', { name: /save/i }))
        fireEvent.click(screen.getByRole('button', { name: /this and following events/i }))
        await waitFor(() =>
          expect(
            useCalendarStore.getState().events.find((e) => e.title === 'Legacy split')
              ?.conferenceProperties
          ).toEqual(lines)
        )
        expect(read).toHaveBeenCalledWith('https://calendar.test/series.ics')
      } finally {
        read.mockRestore()
      }
    })

    it('"This event only" creates an exception on the clicked occurrence date, not the master start', async () => {
      seedSeries()
      render(<EventModal />)

      fireEvent.change(screen.getByPlaceholderText('Event title'), {
        target: { value: 'Just This One' },
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /this event only/i }))

      await waitFor(() => {
        const events = useCalendarStore.getState().events
        // Master title unchanged; the occurrence is excluded from expansion.
        const master = events.find((e) => e.id === 'series-master')
        expect(master?.title).toBe('Original Title')
        expect(master?.excludedDates ?? []).not.toContain('2024-03-15T10:00:00.000Z')
        // Exception event lands on the clicked date (2024-03-15), not 2024-03-01.
        const exception = events.find((e) => e.title === 'Just This One')
        expect(exception).toBeDefined()
        expect(exception?.start).toContain('2024-03-15')
        expect(exception?.recurrence).toBeUndefined()
      })
    })

    it('keeps the selected category on a single-occurrence exception', async () => {
      const store = useCalendarStore.getState()
      store.addCategory({ id: 'work-category', name: 'Work', color: '#4285F4' })
      seedSeries()
      render(<EventModal />)

      fireEvent.click(screen.getByRole('button', { name: 'Work' }))
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /this event only/i }))

      await waitFor(() => {
        const exception = useCalendarStore
          .getState()
          .events.find((event) => event.recurrenceId === '2024-03-15T10:00:00.000Z')
        expect(exception?.categories).toEqual(['Work'])
      })
    })

    it('re-edits an existing exception without changing the recurrence master', async () => {
      const store = useCalendarStore.getState()
      store.addCategory({ id: 'work-category', name: 'Work', color: '#4285F4' })
      store.addEvent({
        id: 'series-master',
        uid: 'series-master',
        calendarId: 'default',
        title: 'Master title',
        start: '2024-03-01T10:00:00',
        end: '2024-03-01T11:00:00',
        isAllDay: false,
        recurrence: { frequency: 'weekly', interval: 1 },
      })
      store.addEvent({
        id: 'series-master-2024-03-15T10:00:00.000Z',
        uid: 'series-master',
        calendarId: 'default',
        title: 'Edited occurrence',
        start: '2024-03-15T10:00:00.000Z',
        end: '2024-03-15T11:00:00.000Z',
        isAllDay: false,
        recurrenceId: '2024-03-15T10:00:00.000Z',
        recurrenceMasterId: 'series-master',
      })
      store.openModal(undefined, undefined, 'series-master-2024-03-15T10:00:00.000Z')
      render(<EventModal />)

      fireEvent.click(screen.getByRole('button', { name: 'Work' }))
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      expect(screen.queryByText('Edit recurring event')).not.toBeInTheDocument()
      await waitFor(() => {
        const events = useCalendarStore.getState().events
        expect(events.find((event) => event.id === 'series-master')?.categories).toEqual([])
        expect(events.find((event) => event.recurrenceId)?.categories).toEqual(['Work'])
      })
    })
  })

  /**
   * Issue #96 — recurring tasks. The modal resolved `selectedEventId` with an
   * exact store lookup, but an expanded occurrence's id is the synthetic
   * `${masterId}-${occurrenceKey}` and matches nothing. That left the modal
   * unable to tell it was editing a task at all: saving wrote `type: 'event'`
   * (the whole series turned into events), the due-date fields were dropped,
   * and the single-occurrence path rejected the all-day occurrence id outright.
   */
  describe('editing a recurring task (issue #96)', () => {
    const seedRecurringTask = (occurrenceId = 'task-master-2024-03-15') => {
      const store = useCalendarStore.getState()
      store.addEvent({
        id: 'task-master',
        uid: 'task-master',
        calendarId: 'default',
        title: 'Water the plants',
        start: '2024-03-01T00:00:00',
        end: '2024-03-01T23:59:59',
        isAllDay: true,
        type: 'task',
        dueDate: '2024-03-01',
        recurrence: { frequency: 'weekly', interval: 1 },
      })
      store.openModal(undefined, undefined, occurrenceId)
    }

    it('stays a task when an occurrence is renamed and applied to all events', async () => {
      seedRecurringTask()
      render(<EventModal />)

      fireEvent.change(screen.getByPlaceholderText('Task title'), {
        target: { value: 'Water the ferns' },
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /all tasks/i }))

      await waitFor(() => {
        const master = useCalendarStore.getState().events.find((e) => e.id === 'task-master')
        expect(master?.title).toBe('Water the ferns')
        expect(master?.type).toBe('task')
        expect(master?.recurrence?.frequency).toBe('weekly')
        // The series anchor must not be dragged to the edited occurrence.
        expect(master?.dueDate).toBe('2024-03-01')
        expect(master?.start).toContain('2024-03-01')
      })
    })

    it('edits a single all-day occurrence instead of rejecting its date-only id', async () => {
      seedRecurringTask()
      render(<EventModal />)

      fireEvent.change(screen.getByPlaceholderText('Task title'), {
        target: { value: 'Just this once' },
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /this task only/i }))

      await waitFor(() => {
        const events = useCalendarStore.getState().events
        expect(events.find((e) => e.id === 'task-master')?.title).toBe('Water the plants')
        const exception = events.find((e) => e.title === 'Just this once')
        expect(exception).toBeDefined()
        expect(exception?.type).toBe('task')
        expect(exception?.recurrenceId).toBe('2024-03-15')
        expect(exception?.dueDate).toBe('2024-03-15')
        expect(exception?.recurrence).toBeUndefined()
      })
    })

    it('applies a switch from date-only to date-and-time across the series', async () => {
      seedRecurringTask()
      render(<EventModal />)

      fireEvent.click(screen.getByText('Due date and time'))
      fireEvent.click(screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /all tasks/i }))

      await waitFor(() => {
        const master = useCalendarStore.getState().events.find((e) => e.id === 'task-master')
        expect(master?.type).toBe('task')
        expect(master?.isAllDay).toBe(false)
        expect(master?.dueDate).toContain('T')
      })
    })
  })

  it('saves an edit that changes only reminders (issue #142)', () => {
    const store = useCalendarStore.getState()
    store.addEvent({
      id: 'reminder-event',
      calendarId: 'default',
      title: 'Reminder Event',
      start: '2024-03-15T10:00:00',
      end: '2024-03-15T11:00:00',
      isAllDay: false,
      reminders: [{ id: 'existing-reminder', minutesBefore: 15, method: 'popup' }],
    })
    store.openModal(undefined, undefined, 'reminder-event')
    render(<EventModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    fireEvent.click(screen.getByRole('button', { name: /add reminder/i }))
    fireEvent.click(screen.getByRole('option', { name: /30 minutes before/i }))
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(
      useCalendarStore.getState().events.find((e) => e.id === 'reminder-event')?.reminders
    ).toEqual(
      expect.arrayContaining([
        { id: 'existing-reminder', minutesBefore: 15, method: 'popup' },
        expect.objectContaining({ minutesBefore: 30, method: 'popup' }),
      ])
    )
  })

  describe('date field changes preserve start<=end (issue #44)', () => {
    it('shifts the end date along with the start date for an overnight event, keeping the range valid', () => {
      const store = useCalendarStore.getState()
      // Overnight event: starts 23:00 on the 13th, ends 01:00 on the 14th.
      store.addEvent({
        id: 'overnight-event',
        calendarId: 'default',
        title: 'Overnight Event',
        start: '2024-03-13T23:00:00',
        end: '2024-03-14T01:00:00',
        isAllDay: false,
      })
      store.openModal(undefined, undefined, 'overnight-event')
      render(<EventModal />)

      // Move the start date forward by one day (14th). The naive "clamp end
      // to start only if start>end" logic left the end date at the 14th,
      // producing start(14th 23:00) > end(14th 01:00) — an invalid range
      // that used to be silently possible. The fix must shift the end date
      // to the 15th too, preserving the original overnight span.
      const startDateInput = document.querySelector(
        '[data-component="event-start-date"]'
      ) as HTMLInputElement
      fireEvent.change(startDateInput, { target: { value: '14/03/2024' } })

      const endDateInput = document.querySelector(
        '[data-component="event-end-date"]'
      ) as HTMLInputElement
      expect(endDateInput.value).toBe('15/03/2024')

      const saveButton = screen.getByRole('button', { name: /save/i })
      expect(saveButton).not.toBeDisabled()
    })
  })

  describe('outside click', () => {
    const clickBackdrop = (): void => {
      fireEvent.click(document.querySelector('[data-component="modal-backdrop"]')!)
    }
    // Longer than the close animation, so "still open" is not "still closing".
    const pastCloseAnimation = (): Promise<void> => new Promise((r) => setTimeout(r, 300))

    beforeEach(() => {
      useCalendarStore.getState().addEvent({
        id: 'outside-click-event',
        calendarId: 'default',
        title: 'Existing Event',
        start: '2024-03-15T10:00:00',
        end: '2024-03-15T11:00:00',
        isAllDay: false,
      })
      useCalendarStore.getState().openModal(undefined, undefined, 'outside-click-event')
    })

    it('closes the modal when nothing was changed', async () => {
      render(<EventModal />)
      clickBackdrop()
      await waitFor(() => expect(useCalendarStore.getState().isModalOpen).toBe(false))
    })

    it('keeps the modal open, on a click or Escape, once a field was changed', async () => {
      render(<EventModal />)
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))
      fireEvent.click(screen.getByRole('button', { name: /add reminder/i }))
      fireEvent.click(screen.getByRole('option', { name: /30 minutes before/i }))

      clickBackdrop()
      fireEvent.keyDown(document, { key: 'Escape' })
      await pastCloseAnimation()
      expect(useCalendarStore.getState().isModalOpen).toBe(true)
    })

    it('closes the modal again once the change was undone', async () => {
      render(<EventModal />)
      const titleInput = screen.getByPlaceholderText('Event title')
      fireEvent.change(titleInput, { target: { value: 'Renamed Event' } })
      clickBackdrop()
      await pastCloseAnimation()
      expect(useCalendarStore.getState().isModalOpen).toBe(true)

      fireEvent.change(titleInput, { target: { value: 'Existing Event' } })
      clickBackdrop()
      await waitFor(() => expect(useCalendarStore.getState().isModalOpen).toBe(false))
    })

    describe('unsaved changes prompt', () => {
      const renameThenClickOutside = (): void => {
        fireEvent.change(screen.getByPlaceholderText('Event title'), {
          target: { value: 'Renamed Event' },
        })
        clickBackdrop()
      }

      it('asks what to do with the changes on a click outside', async () => {
        render(<EventModal />)
        renameThenClickOutside()
        expect(await screen.findByRole('alertdialog', { name: 'Save your changes?' })).toBeVisible()
        expect(useCalendarStore.getState().isModalOpen).toBe(true)
      })

      it('asks instead of closing on Escape', async () => {
        render(<EventModal />)
        fireEvent.change(screen.getByPlaceholderText('Event title'), {
          target: { value: 'Renamed Event' },
        })
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(await screen.findByRole('alertdialog', { name: 'Save your changes?' })).toBeVisible()
        expect(useCalendarStore.getState().isModalOpen).toBe(true)
      })

      it('"Keep editing" returns to the form with the changes intact', async () => {
        render(<EventModal />)
        renameThenClickOutside()
        fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
        expect(useCalendarStore.getState().isModalOpen).toBe(true)
        expect(screen.getByPlaceholderText('Event title')).toHaveValue('Renamed Event')
      })

      it('"Discard" closes the modal and leaves the event as it was', async () => {
        render(<EventModal />)
        renameThenClickOutside()
        fireEvent.click(await screen.findByRole('button', { name: 'Discard changes and close' }))
        await waitFor(() => expect(useCalendarStore.getState().isModalOpen).toBe(false))
        expect(
          useCalendarStore.getState().events.find((e) => e.id === 'outside-click-event')?.title
        ).toBe('Existing Event')
      })

      it('"Save" saves the changes and closes the modal', async () => {
        render(<EventModal />)
        renameThenClickOutside()
        const prompt = await screen.findByRole('alertdialog')
        fireEvent.click(within(prompt).getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(useCalendarStore.getState().isModalOpen).toBe(false))
        expect(
          useCalendarStore.getState().events.find((e) => e.id === 'outside-click-event')?.title
        ).toBe('Renamed Event')
      })

      it('offers no Save while the form cannot be saved', async () => {
        render(<EventModal />)
        fireEvent.change(screen.getByPlaceholderText('Event title'), { target: { value: '  ' } })
        clickBackdrop()
        await screen.findByRole('alertdialog')
        const prompt = screen.getByRole('alertdialog')
        expect(within(prompt).getByRole('button', { name: 'Save' })).toBeDisabled()
      })
    })

    it('keeps the modal open while an attendee address is half typed', async () => {
      render(<EventModal />)
      const attendeeInput = screen.getByLabelText('Add attendee email')
      fireEvent.change(attendeeInput, { target: { value: 'ali' } })
      clickBackdrop()
      await pastCloseAnimation()
      expect(useCalendarStore.getState().isModalOpen).toBe(true)
      expect(attendeeInput).toHaveValue('ali')

      fireEvent.change(attendeeInput, { target: { value: '' } })
      clickBackdrop()
      await waitFor(() => expect(useCalendarStore.getState().isModalOpen).toBe(false))
    })
  })
})
