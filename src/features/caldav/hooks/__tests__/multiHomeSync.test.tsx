import { expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { Sidebar } from '@/features/calendar/components/Sidebar'
import { useCalendarStore } from '@/store/calendarStore'
import { makeEvent } from '@/lib/__tests__/fixtures'
import { CalDAVProvider } from '../CalDAVProvider'
import * as storage from '../../sync/accountStorage'
import { davRoot, multiHomeResponse } from '../../../../../e2e/fixtures/multi-home'

it('sidebar sync keeps group calendars, events and queued edits when a home fails', async () => {
  const data = new Map<string, string>()
  vi.mocked(localStorage.getItem).mockImplementation((key) => data.get(key) ?? null)
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    data.set(key, value)
  })
  const serverUrl = 'https://dav.test' + davRoot
  const account = storage.saveAccount({
    name: 'Group account',
    serverUrl,
    username: 'me',
    credentialId: 'test',
  })
  localStorage.setItem(
    'calino_caldav_credentials',
    JSON.stringify([{ id: 'test', serverUrl, username: 'me', password: 'test' }])
  )
  let fail = false
  let failedRequests = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    if (fail && url.pathname === '/homes/team/') {
      failedRequests++
      return new Response(null, { status: 503 })
    }
    return new Response(multiHomeResponse(url, init.method!), {
      status: 207,
      headers: { 'Content-Type': 'application/xml' },
    })
  })
  const { container } = render(
    <MemoryRouter>
      <CalDAVProvider>
        <Sidebar isOpen />
      </CalDAVProvider>
    </MemoryRouter>
  )
  fireEvent.click(container.querySelector('[data-component="calendar-section-toggle"]')!)
  expect(await screen.findByText('Team calendar')).toBeVisible()
  expect(screen.getByText('My calendar')).toBeVisible()
  await waitFor(() => expect(storage.getAccountById(account.id)?.lastSyncAt).toBeTruthy())
  const group = storage.getAllCalendars().find((cal) => cal.name === 'Team calendar')!
  const event = makeEvent({ calendarId: group.id, title: 'Offline edit' })
  act(() => useCalendarStore.getState().addEvent(event))
  storage.addPendingChange({
    calendarId: group.id,
    eventId: event.id,
    type: 'update',
    data: JSON.stringify(event),
    conflict: true,
  })
  const pending = storage.getPendingChanges()
  fail = true
  const sync = container.querySelector('[data-component="sync-all-calendars"]')!
  fireEvent.click(sync)
  await waitFor(() => expect(failedRequests).toBe(1))
  await waitFor(() => expect(sync).toBeEnabled())
  expect(storage.getAllCalendars()).toContainEqual(group)
  expect(screen.getByText('Team calendar')).toBeVisible()
  expect(useCalendarStore.getState().events).toContainEqual(
    expect.objectContaining({ id: event.id, title: event.title })
  )
  expect(storage.getPendingChanges()).toEqual(pending)
  vi.unstubAllGlobals()
})
