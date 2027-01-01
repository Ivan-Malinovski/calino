import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import type { CalendarBackend } from '../../client/CalendarBackend'
import { createCalendarBackend } from '../../client/createBackend'
import * as credentials from '../../client/credentials'
import { probeConnection } from '../../client/discovery'
import * as storage from '../../sync/accountStorage'
import { useCalDAVInstance } from '../useCalDAV'

vi.mock('../../client/createBackend')
vi.mock('@/features/carddav/client/createBackend', () => ({
  createContactsBackend: async () => ({ fetchAddressBooks: async () => [] }),
}))
vi.mock('../../client/credentials')
vi.mock('../../client/discovery')

const serverUrl = 'https://dav.example.test'
const shared = {
  id: serverUrl + '/shared/',
  url: serverUrl + '/shared/',
  name: 'Shared',
  color: '#4285F4',
  isVisible: true,
  isDefault: false,
  readOnly: false,
  ctag: 'original',
  syncToken: 'original-token',
}
const personal = { ...shared, id: serverUrl + '/personal/', url: serverUrl + '/personal/' }

function account(username: string) {
  return storage.saveAccount({ name: username, serverUrl, username, credentialId: username })
}

describe('CalDAV discovery across accounts', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.mocked(localStorage.getItem).mockImplementation((key) => data.get(key) ?? null)
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
      data.set(key, value)
    })
    vi.clearAllMocks()
    useSettingsStore.setState({ contactsEnabled: true })
    useCalendarStore.setState({ events: [], calendars: [] })
    vi.mocked(probeConnection).mockResolvedValue({ ok: true, protocol: 'caldav' })
    vi.mocked(credentials.getCredentialById).mockImplementation(async (id) => ({
      id,
      serverUrl,
      username: id,
      password: 'old',
    }))
    vi.mocked(credentials.saveCredentials).mockImplementation(async (draft) => ({
      ...draft,
      id: 'new',
    }))
  })

  it('reserves calendars while another add is saving credentials', async () => {
    const backend = {
      fetchCalendars: async () => [shared],
      fetchEvents: async () => [],
      discoverSettingsCalendar: async () => null,
    }
    vi.mocked(createCalendarBackend).mockResolvedValue(backend as unknown as CalendarBackend)
    const { result } = renderHook(() => useCalDAVInstance())
    await act(async () => {
      const results = await Promise.allSettled(
        ['alice', 'bob'].map((user) => result.current.addAccount(serverUrl, user, 'new', user))
      )
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
      expect(results).toContainEqual({
        status: 'rejected',
        reason: expect.objectContaining({ message: expect.stringMatching(/another account/i) }),
      })
    })
    expect(credentials.saveCredentials).toHaveBeenCalledOnce()
    expect(storage.getAllAccounts()).toHaveLength(1)
    expect(storage.getAllCalendars()[0].accountId).toBe(storage.getAllAccounts()[0].id)
  })

  it('allows rediscovery of an own calendar when the shared one is deselected', async () => {
    const owner = account('alice')
    const other = account('bob')
    storage.saveCalendar({ ...shared, accountId: owner.id })
    storage.saveCalendar({ ...personal, accountId: other.id })
    storage.updateAccount(other.id, { collections: { calendars: [personal.url] } })
    const backend = {
      fetchCalendars: async () => [shared, { ...personal, name: 'Updated' }],
      fetchEvents: async () => [],
      discoverSettingsCalendar: async () => null,
    }
    vi.mocked(createCalendarBackend).mockResolvedValue(backend as unknown as CalendarBackend)
    const { result } = renderHook(() => useCalDAVInstance())
    await act(() => result.current.syncAccount(other.id))
    expect(storage.getCalendarsByAccountId(owner.id)).toEqual([{ ...shared, accountId: owner.id }])
    expect(storage.getCalendarsByAccountId(other.id)).toEqual([
      expect.objectContaining({ id: personal.id, name: 'Updated' }),
    ])
  })

  it.each(['add', 'sync', 'change principal'])(
    'rejects a shared URL before any writes during %s',
    async (action) => {
      const owner = account('alice')
      storage.saveCalendar({ ...shared, accountId: owner.id })
      const other = action === 'add' ? undefined : account('bob')
      if (other) storage.saveCalendar({ ...personal, accountId: other.id })

      const backend = {
        fetchCalendars: vi.fn().mockResolvedValue([
          { ...shared, id: serverUrl + '/new/', url: serverUrl + '/new/' },
          { ...shared, readOnly: true, ctag: 'different', syncToken: 'different-token' },
        ]),
        fetchCalendarUser: vi.fn().mockResolvedValue({ address: 'new@example.test' }),
        fetchCalendarOwners: vi.fn().mockResolvedValue([]),
        fetchSubscribedCollections: vi.fn().mockResolvedValue([]),
        fetchEvents: vi.fn().mockResolvedValue([]),
      }
      vi.mocked(createCalendarBackend).mockResolvedValue(backend as unknown as CalendarBackend)
      const { result } = renderHook(() => useCalDAVInstance())
      // Queue after mount so only the account action can trigger replay.
      const calendars = storage.getAllCalendars()
      const accounts = storage.getAllAccounts()
      const events = calendars.map(({ id }) => ({
        id: id + 'event',
        calendarId: id,
        title: 'Local edit',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        syncStatus: 'pending' as const,
      }))
      act(() => useCalendarStore.setState({ events }))
      for (const event of events) {
        storage.addPendingChange({
          type: 'update',
          eventId: event.id,
          calendarId: event.calendarId,
          data: JSON.stringify(event),
        })
      }
      const pending = storage.getPendingChanges()
      await act(async () => {
        const operation = !other
          ? result.current.addAccount(serverUrl, 'bob', 'new', 'Bob')
          : action === 'sync'
            ? result.current.syncAccount(other.id)
            : result.current.updateAccount(other.id, {
                serverUrl,
                username: 'carol',
                password: 'new',
                name: 'Carol',
              })
        await expect.soft(operation).rejects.toThrow(/another account/i)
      })

      expect(storage.getAllCalendars().find((cal) => cal.id === shared.id)).toEqual({
        ...shared,
        accountId: owner.id,
      })
      expect(backend.fetchCalendars).toHaveBeenCalledOnce()
      expect(credentials.saveCredentials).not.toHaveBeenCalled()
      expect(credentials.updateCredential).not.toHaveBeenCalled()
      expect(createCalendarBackend).toHaveBeenCalledOnce()
      expect(vi.mocked(createCalendarBackend).mock.calls[0][1].username).toBe(
        action === 'change principal' ? 'carol' : 'bob'
      )
      expect(backend.fetchCalendarUser).not.toHaveBeenCalled()
      expect(backend.fetchCalendarOwners).not.toHaveBeenCalled()
      expect(backend.fetchSubscribedCollections).not.toHaveBeenCalled()
      expect(backend.fetchEvents).not.toHaveBeenCalled()
      expect(storage.getAllAccounts()).toEqual(accounts)
      expect(storage.getAllCalendars()).toEqual(calendars)
      expect(useCalendarStore.getState().events).toEqual(events)
      expect(storage.getPendingChanges()).toEqual(pending)
    }
  )
})
