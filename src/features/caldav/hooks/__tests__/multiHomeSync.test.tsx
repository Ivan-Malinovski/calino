import { expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { Sidebar } from '@/features/calendar/components/Sidebar'
import { useCalendarStore } from '@/store/calendarStore'
import { makeEvent } from '@/lib/__tests__/fixtures'
import { CalDAVProvider } from '../CalDAVProvider'
import * as storage from '../../sync/accountStorage'
import { getAllSubscriptions } from '@/features/webcal/subscriptionStorage'
import { davRoot, metadataResponse } from '../../../../../e2e/fixtures/multi-home'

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
  let fail: 'metadata' | 'home' | undefined
  let removed = false
  let failedRequests = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const body = String(init.body)
    if (url.pathname.endsWith('.ics'))
      return new Response('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')
    if (
      url.pathname === '/homes/team/' &&
      (fail === 'home' ||
        (fail === 'metadata' && (body.includes('cs:source') || body.includes('<d:owner'))))
    ) {
      failedRequests++
      return new Response(null, { status: 503 })
    }
    if (
      removed &&
      url.pathname === '/homes/team/' &&
      (body.includes('cs:source') || body.includes('<d:owner'))
    ) {
      return new Response(
        `<multistatus xmlns="DAV:"><response><href>/homes/team/shared/</href>
        <propstat><prop><owner/><resourcetype/></prop><status>HTTP/1.1 200 OK</status></propstat>
        </response></multistatus>`,
        { status: 207, headers: { 'Content-Type': 'application/xml' } }
      )
    }
    return new Response(metadataResponse(url, init.method!, body), {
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
  expect(group.owner?.email).toBe('group@example.test')
  const feeds = getAllSubscriptions().map((feed) => feed.id)
  expect(feeds).toHaveLength(2)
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
  const sync = container.querySelector('[data-component="sync-all-calendars"]')!
  for (const mode of ['metadata', 'home'] as const) {
    fail = mode
    failedRequests = 0
    fireEvent.click(sync)
    await waitFor(() => expect(failedRequests).toBe(mode === 'metadata' ? 2 : 1))
    await waitFor(() => expect(sync).toBeEnabled())
    expect(storage.getAllCalendars()).toContainEqual(expect.objectContaining(group))
    expect(screen.getByText('Team calendar')).toBeVisible()
    expect(useCalendarStore.getState().events).toContainEqual(
      expect.objectContaining({ id: event.id, title: event.title })
    )
    expect(storage.getPendingChanges()).toEqual(pending)
    expect(getAllSubscriptions().map((feed) => feed.id)).toEqual(feeds)
    expect(screen.getByText('TeamFeed')).toBeVisible()
  }
  // A complete refresh can still remove the feed and clear the old owner.
  fail = undefined
  removed = true
  fireEvent.click(sync)
  await waitFor(() => expect(getAllSubscriptions().map((feed) => feed.id)).toEqual([feeds[0]]))
  await waitFor(() => expect(sync).toBeEnabled())
  const refreshed = storage.getAllCalendars().find((cal) => cal.id === group.id)
  expect(refreshed).toBeDefined()
  expect(refreshed?.owner).toBeUndefined()
  vi.unstubAllGlobals()
})
