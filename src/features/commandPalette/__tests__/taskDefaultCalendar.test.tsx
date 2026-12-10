import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router'
import { CalDAVProvider } from '@/features/caldav/hooks/CalDAVProvider'
import { EventModal } from '@/features/calendar/components/EventModal'
import { TodoView } from '@/features/calendar/components/TodoView'
import { CalendarSettings } from '@/features/settings/components/CalendarSettings'
import { useCalendarStore } from '@/store/calendarStore'
import type { PropsWithChildren } from 'react'
import { useCommandPalette } from '../hooks/useCommandPalette'

function Providers({ children }: PropsWithChildren) {
  return (
    <MemoryRouter>
      <CalDAVProvider>{children}</CalDAVProvider>
    </MemoryRouter>
  )
}

function configureDefault(id: string) {
  const store = useCalendarStore.getState()
  const offline = {
    id: 'default',
    name: 'Offline Calendar',
    color: '#4285f4',
    isDefault: true,
    isVisible: true,
    showTasksInViews: true,
  }
  useCalendarStore.setState({
    events: [],
    calendars: [
      offline,
      {
        ...offline,
        id: 'work',
        name: 'Work',
        isDefault: false,
        supportedComponents: ['VEVENT', 'VTODO'],
      },
      {
        ...offline,
        id: 'events-only',
        name: 'Events only',
        isDefault: false,
        supportedComponents: ['VEVENT'],
      },
    ],
  })
  store.closeModal()
  const settings = render(<CalendarSettings />, { wrapper: Providers })
  fireEvent.change(screen.getByRole('combobox', { name: /^default calendar$/i }), {
    target: { value: id },
  })
  settings.unmount()
}

describe('default calendar for new tasks', () => {
  const cases = [
    { preferred: 'work', destination: 'work' },
    { preferred: 'events-only', destination: 'default' },
  ]

  async function quickAddTask() {
    const { result } = renderHook(() => useCommandPalette({ isOpen: true }), { wrapper: Providers })
    act(() => result.current.setQuery('todo buy milk'))
    const index = result.current.items.findIndex((item) => item.itemType === 'quick-add')
    expect(index).toBeGreaterThanOrEqual(0)
    await act(async () => {
      await result.current.executeSelected(index)
    })
  }

  it.each(cases)('uses $destination in the Tasks composer with $preferred selected', (entry) => {
    configureDefault(entry.preferred)
    const { container } = render(
      <>
        <TodoView />
        <EventModal />
      </>,
      { wrapper: Providers }
    )
    fireEvent.click(container.querySelector('[data-component="add-task-button"]')!)
    const composer = screen.getByPlaceholderText('What needs doing?')
    fireEvent.change(composer, { target: { value: 'Draft agenda' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(
      screen.getByRole('dialog').querySelector('[data-component="event-calendar-select"]')
    ).toHaveValue(entry.destination)
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(useCalendarStore.getState().events).toEqual([
      expect.objectContaining({
        title: 'Draft agenda',
        type: 'task',
        calendarId: entry.destination,
      }),
    ])
  })

  it.each(cases)('uses $destination in quick-add with $preferred selected', async (entry) => {
    configureDefault(entry.preferred)
    await quickAddTask()
    expect(useCalendarStore.getState().events).toEqual([
      expect.objectContaining({ title: 'Buy milk', type: 'task', calendarId: entry.destination }),
    ])
  })

  it('skips a read-only task-capable default in quick-add', async () => {
    configureDefault('work')
    useCalendarStore.getState().updateCalendar('work', { readOnly: true })
    await quickAddTask()
    expect(useCalendarStore.getState().events).toEqual([
      expect.objectContaining({ type: 'task', calendarId: 'default' }),
    ])
  })

  it('does not quick-add to an unrelated calendar when the default is incompatible and Offline is absent', async () => {
    configureDefault('events-only')
    const { calendars } = useCalendarStore.getState()
    useCalendarStore.setState({
      calendars: calendars.filter((calendar) => calendar.id !== 'default'),
    })
    await quickAddTask()
    expect(useCalendarStore.getState().events).toEqual([])
  })

  it('creates no task in quick-add when no writable task calendar exists', async () => {
    configureDefault('events-only')
    const store = useCalendarStore.getState()
    store.updateCalendar('work', { readOnly: true })
    store.updateCalendar('default', { supportedComponents: ['VEVENT'] })
    await quickAddTask()
    expect(useCalendarStore.getState().events).toEqual([])
  })
})
