import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import * as rawIcs from '@/lib/rawIcsStore'
import { useConfigStore } from '@/store/configStore'
import { showBrokenEventsNotification, showDuplicateUidNotification, showToast } from '@/lib/toast'
import type { CalendarEvent } from '@/types'
import type { CalDAVCalendar } from '../../types'
import type { CalDAVClient } from '../../client/CalDAVClient'

// ---------------------------------------------------------------------------
// Mock every module that useCalDAV imports from
// ---------------------------------------------------------------------------
vi.mock('@/lib/rawIcsStore')
vi.mock('../../client/discovery')
vi.mock('@/features/jmap/backend/JmapCalendarBackend', () => ({
  createJmapCalendarBackend: vi.fn(),
}))

vi.mock('../../client/credentials')
vi.mock('../../sync/accountStorage', async (importOriginal) => {
  const storage = vi.mockObject(await importOriginal<typeof import('../../sync/accountStorage')>())
  // The calendar store checks cursors during module hydration, before beforeEach.
  storage.getAllCalendars.mockReturnValue([])
  return storage
})
vi.mock('../../adapter/iCalendarAdapter')
vi.mock('../../client/CalDAVClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../client/CalDAVClient')>()
  return {
    ...actual,
    createCalDAVClient: vi.fn(),
  }
})
vi.mock('../../sync/syncEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../sync/syncEngine')>()
  return {
    ...actual,
    SyncEngine: vi.fn(),
    createSyncEngine: vi.fn(),
  }
})
vi.mock('@/lib/uuid')
vi.mock('@/lib/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/toast')>()
  return {
    ...actual,
    showToast: vi.fn(),
    showBrokenEventsNotification: vi.fn(),
    showDuplicateUidNotification: vi.fn(),
  }
})

// ---------------------------------------------------------------------------
// Helper: typed access to mocked modules
// ---------------------------------------------------------------------------
import * as discovery from '../../client/discovery'
import { createJmapCalendarBackend } from '@/features/jmap/backend/JmapCalendarBackend'
import * as credentials from '../../client/credentials'
import * as accountStorage from '../../sync/accountStorage'
import * as iCalendarAdapter from '../../adapter/iCalendarAdapter'
import * as CalDAVClientModule from '../../client/CalDAVClient'
import * as SyncEngineModule from '../../sync/syncEngine'
import { resetBackendPool } from '../../client/backendPool'
import { useCalDAVInstance as useCalDAV } from '../useCalDAV'

type MockDiscovery = typeof discovery & {
  discoverServerUrl: ReturnType<typeof vi.fn>
  testConnection: ReturnType<typeof vi.fn>
  probeConnection: ReturnType<typeof vi.fn>
  expandProviderUrl: ReturnType<typeof vi.fn>
}
type MockCredentials = typeof credentials & {
  saveCredentials: ReturnType<typeof vi.fn>
  getCredentialById: ReturnType<typeof vi.fn>
  deleteCredential: ReturnType<typeof vi.fn>
  updateCredential: ReturnType<typeof vi.fn>
}
type MockAccountStorage = typeof accountStorage & {
  getAllAccounts: ReturnType<typeof vi.fn>
  getAllCalendars: ReturnType<typeof vi.fn>
  getPendingChanges: ReturnType<typeof vi.fn>
  saveAccount: ReturnType<typeof vi.fn>
  deleteAccount: ReturnType<typeof vi.fn>
  updateAccount: ReturnType<typeof vi.fn>
  getAccountById: ReturnType<typeof vi.fn>
  getCalendarsByAccountId: ReturnType<typeof vi.fn>
  updateAccountLastSync: ReturnType<typeof vi.fn>
  addPendingChange: ReturnType<typeof vi.fn>
  removePendingChange: ReturnType<typeof vi.fn>
  updatePendingChangeRetry: ReturnType<typeof vi.fn>
  saveCalendar: ReturnType<typeof vi.fn>
  deleteCalendarsByAccountId: ReturnType<typeof vi.fn>
  deleteCalendar: ReturnType<typeof vi.fn>
  updateCalendar: ReturnType<typeof vi.fn>
}
type MockCalDAVClient = typeof CalDAVClientModule & {
  createCalDAVClient: ReturnType<typeof vi.fn>
}
type MockSyncEngine = typeof SyncEngineModule & {
  SyncEngine: ReturnType<typeof vi.fn>
}

const mockDiscovery = discovery as unknown as MockDiscovery
const mockCredentials = credentials as unknown as MockCredentials
const mockAccountStorage = accountStorage as unknown as MockAccountStorage
const mockCalDAVClient = CalDAVClientModule as unknown as MockCalDAVClient
const mockSyncEngine = SyncEngineModule as unknown as MockSyncEngine

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const mockEvent: CalendarEvent = {
  id: 'evt-1',
  calendarId: 'cal-1',
  title: 'Test Event',
  start: '2025-06-01T10:00:00',
  end: '2025-06-01T11:00:00',
  isAllDay: false,
}

const mockAccount = {
  id: 'acc-1',
  name: 'Test Account',
  serverUrl: 'https://caldav.example.com',
  proxyUrl: null,
  username: 'user',
  credentialId: 'cred-1',
  createdAt: '2025-01-01T00:00:00Z',
  lastSyncAt: null,
}

const mockCalendar = {
  id: 'cal-1',
  accountId: 'acc-1',
  url: 'https://caldav.example.com/cal/main/',
  name: 'Main Calendar',
  color: '#4285F4',
  ctag: null,
  syncToken: null,
  isVisible: true,
  isDefault: true,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('useCalDAV', () => {
  // Track sync engine instance mocks so tests can configure pushEvent etc.
  let mockSyncEngineInstance: {
    pushEvent: ReturnType<typeof vi.fn>
    updateEvent: ReturnType<typeof vi.fn>
    updateEventGroup: ReturnType<typeof vi.fn>
    putEventGroup: ReturnType<typeof vi.fn>
    deleteEvent: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rawIcs.getRawIcs).mockResolvedValue(undefined)
    vi.mocked(rawIcs.putRawIcs).mockResolvedValue(undefined)
    vi.mocked(rawIcs.deleteRawIcs).mockResolvedValue(undefined)
    vi.mocked(rawIcs.deleteRawIcsForCalendar).mockResolvedValue(undefined)
    vi.mocked(iCalendarAdapter.parseICALDataAsync).mockImplementation((data, calendarId) =>
      Promise.resolve(iCalendarAdapter.parseICALData(data, calendarId))
    )
    vi.mocked(iCalendarAdapter.parseICALDataAsyncWithStatus).mockImplementation(
      async (data, calendarId) => {
        const events = (await iCalendarAdapter.parseICALDataAsync(data, calendarId)) ?? []
        return { events, hadParseFailures: !data.trim() || events.length === 0 }
      }
    )

    // Default mock returns for store lookups
    mockAccountStorage.getAllAccounts.mockReturnValue([])
    mockAccountStorage.getAllCalendars.mockReturnValue([])
    mockAccountStorage.getPendingChanges.mockReturnValue([])
    mockAccountStorage.getCalendarsByAccountId.mockReturnValue([])
    mockAccountStorage.getAccountById.mockReturnValue(undefined)
    mockAccountStorage.addPendingChange.mockReturnValue(undefined)
    mockAccountStorage.removePendingChange.mockReturnValue(undefined)
    mockAccountStorage.updatePendingChangeRetry.mockReturnValue(undefined)
    mockAccountStorage.updateAccountLastSync.mockReturnValue(undefined)

    // Discovery defaults
    mockDiscovery.discoverServerUrl.mockResolvedValue('https://caldav.example.com')
    mockDiscovery.testConnection.mockResolvedValue(true)
    mockDiscovery.expandProviderUrl.mockReturnValue(null)
    mockDiscovery.probeConnection.mockResolvedValue({
      ok: true,
      status: 207,
      resolvedUrl: 'https://caldav.example.com',
    })
    mockCredentials.saveCredentials.mockReturnValue({
      id: 'cred-1',
      serverUrl: '',
      username: '',
      password: '',
    })
    mockCredentials.getCredentialById.mockReturnValue({
      id: 'cred-1',
      serverUrl: 'https://caldav.example.com',
      username: 'test',
      password: 'test',
    })
    mockCredentials.deleteCredential.mockReturnValue(undefined)

    // Default client (fetchEvents returns empty)
    mockCalDAVClient.createCalDAVClient.mockResolvedValue({
      fetchEvents: vi.fn().mockResolvedValue([]),
      fetchCalendars: vi.fn().mockResolvedValue([]),
      createEvent: vi.fn(),
      updateEvent: vi.fn(),
      deleteEvent: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>)

    // SyncEngine instance mock
    mockSyncEngineInstance = {
      pushEvent: vi.fn().mockResolvedValue({ url: 'https://...', etag: 'abc' }),
      updateEvent: vi.fn().mockResolvedValue({ url: 'https://...', etag: 'def' }),
      updateEventGroup: vi
        .fn()
        .mockResolvedValue({ url: 'https://series.ics', etag: 'group-etag' }),
      putEventGroup: vi.fn().mockResolvedValue({ url: 'https://series.ics', etag: 'group-etag' }),
      deleteEvent: vi.fn().mockResolvedValue(undefined),
    }
    mockSyncEngine.SyncEngine.mockImplementation(function () {
      return mockSyncEngineInstance
    })

    // Reset Zustand stores
    const calStore = useCalendarStore.getState()
    calStore.events.forEach((e) => calStore.deleteEvent(e.id))
    calStore.calendars.forEach((c) => calStore.deleteCalendar(c.id))
    calStore.addCalendar({
      id: 'default',
      name: 'Offline calendar',
      color: '#4285F4',
      isVisible: true,
      isDefault: true,
      showTasksInViews: true,
    })

    // Reset settings to defaults
    useSettingsStore.getState().updateSettings({
      caldavDebugMode: false,
      conflictResolution: 'server-wins',
    })
  })

  // -----------------------------------------------------------------------
  // Bug 18: No retry limit on pending changes
  // -----------------------------------------------------------------------
  describe('Bug 18: pending change retry limit', () => {
    it('drops pending changes that have exceeded MAX_RETRIES (10)', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-exhausted',
          type: 'create',
          eventId: 'evt-exhausted',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 10, // at limit
        },
      ] as any)

      renderHook(() => useCalDAV())

      // Should have been removed without attempting to push
      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-exhausted')
      })

      expect(mockSyncEngineInstance.pushEvent).not.toHaveBeenCalled()
    })

    it('drops pending changes that have exceeded MAX_RETRIES (11)', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-over',
          type: 'update',
          eventId: 'evt-over',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 15, // way over limit
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-over')
      })

      expect(mockSyncEngineInstance.updateEvent).not.toHaveBeenCalled()
    })

    it('still processes pending changes below the retry limit', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-ok',
          type: 'create',
          eventId: 'evt-ok',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 3, // below limit of 10
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalled()
      })

      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-ok')
    })

    it('processes pending changes at retryCount 9 (just below limit)', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-ninth',
          type: 'create',
          eventId: 'evt-ninth',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 9, // one below limit
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalled()
      })

      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-ninth')
    })

    it('processes a mix of exhausted and valid pending changes', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-exhausted',
          type: 'create',
          eventId: 'evt-exhausted',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 10,
        },
        {
          id: 'pc-valid',
          type: 'create',
          eventId: 'evt-valid',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 2,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalled()
      })

      // The exhausted one was removed, the valid one was processed and removed
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-exhausted')
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-valid')
      // Only one push (for the valid one)
      expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledTimes(1)
    })

    it('does not call updatePendingChangeRetry for exhausted changes', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-exhausted',
          type: 'create',
          eventId: 'evt-exhausted',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 10,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-exhausted')
      })

      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
    })
  })

  // -----------------------------------------------------------------------
  // Bug 17: deleteEvent uses etag from store
  // -----------------------------------------------------------------------
  describe('Bug 17: deleteEvent uses stored etag', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('passes the event etag from the store to deleteEvent', async () => {
      // Add event with etag to the Zustand store
      const eventWithEtag: CalendarEvent = {
        ...mockEvent,
        etag: '"server-etag-abc"',
      }
      act(() => {
        useCalendarStore.getState().addEvent(eventWithEtag)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.deleteEvent('cal-1', 'evt-1')
      })

      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/evt-1.ics',
        '"server-etag-abc"'
      )
    })

    it('falls back to empty string when event has no etag', async () => {
      // Add event without etag
      act(() => {
        useCalendarStore.getState().addEvent(mockEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.deleteEvent('cal-1', 'evt-1')
      })

      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/evt-1.ics',
        ''
      )
    })

    it('falls back to empty string when event is no longer in the store', async () => {
      // Event not added to the store (e.g., optimistic delete removed it)
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.deleteEvent('cal-1', 'evt-gone')
      })

      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/evt-gone.ics',
        ''
      )
    })

    it('passes stored etag when pending change processing triggers a delete', async () => {
      // Add event with etag to the store
      const eventWithEtag: CalendarEvent = {
        ...mockEvent,
        etag: '"pending-etag-xyz"',
      }
      act(() => {
        useCalendarStore.getState().addEvent(eventWithEtag)
      })

      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-del',
          type: 'delete',
          eventId: 'evt-1',
          calendarId: 'cal-1',
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalled()
      })

      // Bug 17: should use the etag from the store, not empty string
      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/evt-1.ics',
        '"pending-etag-xyz"'
      )
    })
  })

  // -----------------------------------------------------------------------
  // createEvent
  // -----------------------------------------------------------------------
  describe('createEvent', () => {
    beforeEach(() => {
      // Set up storage to return a known account + calendar
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('pushes event to the server via SyncEngine and records last sync', async () => {
      const { result } = renderHook(() => useCalDAV())
      // Wait for mount effect
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.createEvent('cal-1', mockEvent)
      })

      expect(mockSyncEngine.SyncEngine).toHaveBeenCalledWith(expect.anything(), 'cal-1')
      expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'evt-1', title: 'Test Event', sequence: 0 })
      )
      expect(mockAccountStorage.updateAccountLastSync).toHaveBeenCalledWith('acc-1')
    })

    it('adds a pending change and re-throws when server push fails', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(new Error('Network error'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.createEvent('cal-1', mockEvent)).rejects.toThrow(
          'Network error'
        )
      })

      expect(mockAccountStorage.addPendingChange).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'create',
          eventId: 'evt-1',
          calendarId: 'cal-1',
        })
      )
    })

    it('bumps pendingChanges count in syncState on failure', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(new Error('Fail'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.createEvent('cal-1', mockEvent)).rejects.toThrow()
      })

      expect(result.current.syncState.pendingChanges).toBe(1)
    })

    it('gracefully handles missing calendar without throwing', async () => {
      // No calendars or accounts in storage
      mockAccountStorage.getAllAccounts.mockReturnValue([])
      mockAccountStorage.getAllCalendars.mockReturnValue([])

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(0))

      await act(async () => {
        // Should NOT throw
        await result.current.createEvent('non-existent', mockEvent)
      })

      expect(mockSyncEngineInstance.pushEvent).not.toHaveBeenCalled()
      expect(mockAccountStorage.addPendingChange).not.toHaveBeenCalled()
    })

    it('throws "Credentials not found" when credential lookup fails', async () => {
      mockCredentials.getCredentialById.mockReturnValue(undefined)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.createEvent('cal-1', mockEvent)).rejects.toThrow(
          'Credentials not found'
        )
      })
    })

    it('stores serialised event data in the pending change', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(new Error('Fail'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.createEvent('cal-1', mockEvent)).rejects.toThrow()
      })

      expect(mockAccountStorage.addPendingChange).toHaveBeenCalledWith(
        expect.objectContaining({
          data: JSON.stringify(mockEvent),
        })
      )
    })
  })

  // -----------------------------------------------------------------------
  // updateEvent
  // -----------------------------------------------------------------------
  describe('updateEvent', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('calls SyncEngine.updateEvent with incremented sequence', async () => {
      const eventWithSeq: CalendarEvent = { ...mockEvent, sequence: 2, etag: 'old-etag' }

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.updateEvent('cal-1', eventWithSeq)
      })

      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'evt-1', sequence: 3 }),
        'old-etag'
      )
    })

    it('adds a pending change when update fails', async () => {
      mockSyncEngineInstance.updateEvent.mockRejectedValue(new Error('Update failed'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.updateEvent('cal-1', mockEvent)).rejects.toThrow(
          'Update failed'
        )
      })

      expect(mockAccountStorage.addPendingChange).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'update', eventId: 'evt-1', calendarId: 'cal-1' })
      )
    })

    it('bumps pendingChanges count on update failure', async () => {
      mockSyncEngineInstance.updateEvent.mockRejectedValue(new Error('Fail'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.updateEvent('cal-1', mockEvent)).rejects.toThrow()
      })

      expect(result.current.syncState.pendingChanges).toBe(1)
    })

    it('queues a move carrying the whole recurrence group when a move fails', async () => {
      // Regression: a failed live move used to queue only the master, so a
      // replayed move silently stripped a series' detached overrides.
      const sourceCalendar = {
        ...mockCalendar,
        id: 'cal-2',
        url: 'https://caldav.example.com/cal/source/',
      }
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar, sourceCalendar])

      const href = 'https://caldav.example.com/cal/source/series.ics'
      const master: CalendarEvent = {
        ...mockEvent,
        id: 'series',
        uid: 'series',
        calendarId: 'cal-2',
        resourceHref: href,
        recurrence: { frequency: 'weekly', interval: 1 },
      }
      const override: CalendarEvent = {
        ...mockEvent,
        id: 'override-1',
        uid: 'series',
        calendarId: 'cal-2',
        resourceHref: href,
        recurrenceId: '2026-08-10T10:00:00',
        recurrenceMasterId: 'series',
      }
      act(() => {
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(override)
      })

      mockSyncEngineInstance.putEventGroup.mockRejectedValue(new Error('destination unavailable'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.updateEvent('cal-1', master)).rejects.toThrow(
          'destination unavailable'
        )
      })

      expect(mockAccountStorage.addPendingChange).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'move', eventId: 'series', calendarId: 'cal-1' })
      )
      const moveCall = mockAccountStorage.addPendingChange.mock.calls.find(
        (call) => (call[0] as { type?: string }).type === 'move'
      )
      const parsed = JSON.parse((moveCall?.[0] as { data?: string }).data ?? '{}') as {
        events?: CalendarEvent[]
      }
      expect(parsed.events?.map((e) => e.id)).toEqual(['series', 'override-1'])
    })

    it('gracefully handles missing calendar on update', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([])
      mockAccountStorage.getAllCalendars.mockReturnValue([])

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(0))

      await act(async () => {
        await result.current.updateEvent('non-existent', mockEvent)
      })

      expect(mockSyncEngineInstance.updateEvent).not.toHaveBeenCalled()
    })

    it('re-creates the WHOLE group, not just the master, when a move loses its source', async () => {
      // Regression: the MoveLostSourceError recovery (source deleted to satisfy
      // a UID-conflict server, then the destination write failed) used to
      // queue a create carrying only the master, permanently dropping a
      // series' detached overrides.
      const sourceCalendar = {
        ...mockCalendar,
        id: 'cal-2',
        url: 'https://caldav.example.com/cal/source/',
      }
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar, sourceCalendar])

      const href = 'https://caldav.example.com/cal/source/series.ics'
      const master: CalendarEvent = {
        ...mockEvent,
        id: 'series',
        uid: 'series',
        calendarId: 'cal-2',
        resourceHref: href,
        recurrence: { frequency: 'weekly', interval: 1 },
      }
      const override: CalendarEvent = {
        ...mockEvent,
        id: 'override-1',
        uid: 'series',
        calendarId: 'cal-2',
        resourceHref: href,
        recurrenceId: '2026-08-10T10:00:00',
        recurrenceMasterId: 'series',
      }
      act(() => {
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(override)
      })

      // UID conflict on the destination → source gets deleted… then the
      // destination write fails again → MoveLostSourceError.
      mockSyncEngineInstance.putEventGroup
        .mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 }))
        .mockRejectedValueOnce(new Error('destination unavailable'))
      mockSyncEngineInstance.deleteEvent.mockResolvedValue(undefined)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.updateEvent('cal-1', master)).rejects.toThrow(
          'Move lost its source'
        )
      })

      const createCall = mockAccountStorage.addPendingChange.mock.calls.find(
        (call) => (call[0] as { type?: string }).type === 'create'
      )
      expect(createCall).toBeDefined()
      const parsed = JSON.parse((createCall?.[0] as { data?: string }).data ?? '{}') as {
        events?: CalendarEvent[]
      }
      // The full group survives the recovery, with the dead source hrefs
      // cleared so the replay writes fresh resources.
      expect(parsed.events?.map((e) => e.id)).toEqual(['series', 'override-1'])
      for (const event of parsed.events ?? []) {
        expect(event.resourceHref).toBeUndefined()
        expect(event.etag).toBeUndefined()
      }
    })
  })

  describe('saveRecurrenceOverride', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('removes future overrides from the grouped CalDAV resource and local store', async () => {
      const master: CalendarEvent = {
        ...mockEvent,
        id: 'series',
        uid: 'series',
        recurrence: { frequency: 'daily', interval: 1 },
      }
      const past: CalendarEvent = {
        ...mockEvent,
        id: 'past',
        uid: 'series',
        recurrenceId: '2026-04-14T09:00:00Z',
        recurrenceMasterId: master.id,
      }
      const selected: CalendarEvent = {
        ...past,
        id: 'selected',
        recurrenceId: '2026-04-15T09:00:00Z',
      }
      const future: CalendarEvent = {
        ...past,
        id: 'future',
        recurrenceId: '2026-04-16T09:00:00Z',
      }
      act(() => {
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(past)
        useCalendarStore.getState().addEvent(selected)
        useCalendarStore.getState().addEvent(future)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.saveRecurrenceOverride('cal-1', master, null, [selected.id, future.id])
      })

      expect(mockSyncEngineInstance.updateEventGroup).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ id: master.id }),
          expect.objectContaining({ id: past.id }),
        ]),
        ''
      )
      const groupedEvents = mockSyncEngineInstance.updateEventGroup.mock.calls[0][0]
      expect(groupedEvents.map((event: CalendarEvent) => event.id)).not.toContain(selected.id)
      expect(groupedEvents.map((event: CalendarEvent) => event.id)).not.toContain(future.id)
      expect(useCalendarStore.getState().events.some((event) => event.id === past.id)).toBe(true)
      expect(useCalendarStore.getState().events.some((event) => event.id === selected.id)).toBe(
        false
      )
      expect(useCalendarStore.getState().events.some((event) => event.id === future.id)).toBe(false)
    })

    it('preserves unrelated events stored in the same CalDAV resource', async () => {
      const resourceHref = `${mockCalendar.url}shared.ics`
      const master: CalendarEvent = {
        ...mockEvent,
        id: 'series',
        uid: 'series',
        resourceHref,
        recurrence: { frequency: 'daily', interval: 1 },
      }
      const unrelated: CalendarEvent = {
        ...mockEvent,
        id: 'unrelated',
        uid: 'unrelated',
        title: 'Must remain',
        resourceHref,
      }
      const exception: CalendarEvent = {
        ...mockEvent,
        id: 'series-2026-04-15T09:00:00Z',
        uid: 'series',
        resourceHref,
        recurrenceId: '2026-04-15T09:00:00Z',
        recurrenceMasterId: master.id,
        categories: ['Work'],
      }
      act(() => {
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(unrelated)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.saveRecurrenceOverride('cal-1', master, exception)
      })

      const groupedEvents = mockSyncEngineInstance.updateEventGroup.mock.calls[0][0]
      expect(groupedEvents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: master.id }),
          expect.objectContaining({ id: exception.id, categories: ['Work'] }),
          expect.objectContaining({ id: unrelated.id, title: 'Must remain' }),
        ])
      )
      expect(useCalendarStore.getState().events.find((event) => event.id === unrelated.id)).toEqual(
        expect.objectContaining({ resourceHref: 'https://series.ics', etag: 'group-etag' })
      )
    })

    // R2.7 — recurring VTODOs (issue #96). Per RFC 4791 §4.1 a master and its
    // overrides must share ONE calendar object resource, so the two write
    // paths that take a single event have to divert for task overrides.
    describe('recurring VTODO writes', () => {
      const taskMaster: CalendarEvent = {
        ...mockEvent,
        id: 'gym',
        uid: 'gym',
        type: 'task',
        title: 'Exercise',
        dueDate: mockEvent.start,
        rruleString: 'FREQ=WEEKLY;BYDAY=TU',
        resourceHref: `${mockCalendar.url}gym.ics`,
      }
      const taskOverride: CalendarEvent = {
        ...taskMaster,
        id: 'gym-2026-04-15T09:00:00Z',
        recurrenceId: '2026-04-15T09:00:00Z',
        recurrenceMasterId: 'gym',
        rruleString: undefined,
        completed: true,
        taskStatus: 'COMPLETED',
      }

      it('does not pull a separately addressed task into a grouped cancellation', async () => {
        const separate = { ...taskOverride, resourceHref: `${mockCalendar.url}exception.ics` }
        act(() => {
          useCalendarStore.getState().addEvent(taskMaster)
          useCalendarStore.getState().addEvent(separate)
        })
        const { result } = renderHook(() => useCalDAV())
        await waitFor(() => expect(result.current.accounts.length).toBe(1))
        const cancelled: CalendarEvent = {
          ...taskOverride,
          id: 'later',
          recurrenceId: '2026-04-22T09:00:00Z',
          completed: false,
          taskStatus: 'CANCELLED',
        }
        await act(async () => {
          await result.current.updateEvent('cal-1', cancelled)
        })
        const group: CalendarEvent[] = mockSyncEngineInstance.updateEventGroup.mock.calls[0][0]
        expect(group.map((e) => e.id)).toEqual(['gym', 'later'])
        expect(
          useCalendarStore.getState().events.find((e) => e.id === separate.id)?.resourceHref
        ).toBe(separate.resourceHref)
      })

      it('writes master + override as one group instead of a standalone PUT', async () => {
        act(() => {
          useCalendarStore.getState().addEvent(taskMaster)
        })

        const { result } = renderHook(() => useCalDAV())
        await waitFor(() => expect(result.current.accounts.length).toBe(1))
        await act(async () => {
          await result.current.updateEvent('cal-1', taskOverride)
        })

        // A standalone updateEvent would have orphaned the override on its own
        // href, splitting the UID across two resources.
        expect(mockSyncEngineInstance.updateEvent).not.toHaveBeenCalled()
        const groupedEvents = mockSyncEngineInstance.updateEventGroup.mock.calls[0][0]
        expect(groupedEvents).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'gym', rruleString: 'FREQ=WEEKLY;BYDAY=TU' }),
            expect.objectContaining({ id: taskOverride.id, taskStatus: 'COMPLETED' }),
          ])
        )
      })

      it('rewrites the group rather than DELETEing the resource an override shares', async () => {
        act(() => {
          useCalendarStore.getState().addEvent(taskMaster)
          useCalendarStore.getState().addEvent(taskOverride)
        })

        const { result } = renderHook(() => useCalDAV())
        await waitFor(() => expect(result.current.accounts.length).toBe(1))
        await act(async () => {
          await result.current.deleteEvent('cal-1', taskOverride.id)
        })

        // DELETE would take the master's whole series with it.
        expect(mockSyncEngineInstance.deleteEvent).not.toHaveBeenCalled()
        const groupedEvents = mockSyncEngineInstance.updateEventGroup.mock.calls[0][0]
        expect(groupedEvents.map((event: CalendarEvent) => event.id)).not.toContain(taskOverride.id)
        expect(
          useCalendarStore.getState().events.some((event) => event.id === taskOverride.id)
        ).toBe(false)
      })
    })
  })

  // -----------------------------------------------------------------------
  // deleteEvent (direct, not via pending changes)
  // -----------------------------------------------------------------------
  describe('deleteEvent', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('calls SyncEngine.deleteEvent with the correct URL and removes from store', async () => {
      // Add event to the Zustand store so we can verify it gets removed
      act(() => {
        useCalendarStore.getState().addEvent(mockEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.deleteEvent('cal-1', 'evt-1')
      })

      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/evt-1.ics',
        ''
      )

      // Verify the event was removed from the store
      const store = useCalendarStore.getState()
      expect(store.events.find((e) => e.id === 'evt-1')).toBeUndefined()
    })

    it('adds a pending change when server delete fails', async () => {
      mockSyncEngineInstance.deleteEvent.mockRejectedValue(new Error('Delete failed'))

      act(() => {
        useCalendarStore.getState().addEvent(mockEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.deleteEvent('cal-1', 'evt-1')).rejects.toThrow('Delete failed')
      })

      expect(mockAccountStorage.addPendingChange).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'delete', eventId: 'evt-1', calendarId: 'cal-1' })
      )
    })

    it('bumps pendingChanges count on delete failure', async () => {
      mockSyncEngineInstance.deleteEvent.mockRejectedValue(new Error('Fail'))

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.deleteEvent('cal-1', 'evt-1')).rejects.toThrow()
      })

      expect(result.current.syncState.pendingChanges).toBe(1)
    })

    it('returns early if calendar not found', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([])
      mockAccountStorage.getAllCalendars.mockReturnValue([])

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        // Should not throw
        await result.current.deleteEvent('non-existent-cal', 'event-1')
      })

      expect(mockSyncEngineInstance.deleteEvent).not.toHaveBeenCalled()
    })
  })

  // -----------------------------------------------------------------------
  // Pending change queue processing
  // -----------------------------------------------------------------------
  describe('pending change queue', () => {
    it('processes pending creates on mount', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-1',
          type: 'create',
          eventId: 'evt-pc',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      // processPendingChanges runs on mount, should call pushEvent
      await waitFor(() => {
        expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalled()
      })

      // After successful processing, the change is removed
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-1')
    })

    it('replays a grouped create through putEventGroup, preserving overrides', async () => {
      // The MoveLostSourceError recovery queues { events: [...] }; replaying
      // it must write the whole group in one resource, not just the master.
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      const master = { ...mockEvent, id: 'series', uid: 'series' }
      const override = {
        ...mockEvent,
        id: 'override-1',
        uid: 'series',
        recurrenceId: '2026-08-10T10:00:00',
        recurrenceMasterId: 'series',
      }
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-group',
          type: 'create',
          eventId: 'series',
          calendarId: 'cal-1',
          data: JSON.stringify({
            events: [
              { ...master, resourceHref: undefined, etag: undefined },
              { ...override, resourceHref: undefined, etag: undefined },
            ],
          }),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)
      act(() => {
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(override)
      })

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.putEventGroup).toHaveBeenCalledWith(
          expect.arrayContaining([expect.objectContaining({ id: 'series' })])
        )
      })
      expect(mockSyncEngineInstance.pushEvent).not.toHaveBeenCalled()
      const group = mockSyncEngineInstance.putEventGroup.mock.calls[0][0]
      expect(group.map((e: CalendarEvent) => e.id)).toEqual(['series', 'override-1'])
      // Both members are marked synced at the new href.
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-group')
      const series = useCalendarStore.getState().events.find((e) => e.id === 'series')
      const ovr = useCalendarStore.getState().events.find((e) => e.id === 'override-1')
      expect(series?.syncStatus).toBe('synced')
      expect(ovr?.syncStatus).toBe('synced')
    })

    it('processes pending updates on mount', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-upd',
          type: 'update',
          eventId: 'evt-upd',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalled()
      })

      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-upd')
    })

    it('processes pending deletes on mount', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-del',
          type: 'delete',
          eventId: 'evt-del',
          calendarId: 'cal-1',
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalled()
      })

      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-del')
    })

    it('removes the event from the store after a successful pending delete', async () => {
      // A failed delete re-adds the event with syncStatus='failed'. When the
      // retry succeeds, processPendingChanges must remove it from the store,
      // otherwise it lingers as a ghost (gone on server, still local).
      act(() => {
        useCalendarStore.getState().addEvent({
          ...mockEvent,
          id: 'evt-del',
          syncStatus: 'failed',
        })
      })
      expect(useCalendarStore.getState().events.some((e) => e.id === 'evt-del')).toBe(true)

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-del',
          type: 'delete',
          eventId: 'evt-del',
          calendarId: 'cal-1',
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalled()
      })

      await waitFor(() => {
        expect(useCalendarStore.getState().events.some((e) => e.id === 'evt-del')).toBe(false)
      })
    })

    it('retries pending changes on 30-second interval', async () => {
      vi.useFakeTimers()

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-int',
          type: 'create',
          eventId: 'evt-int',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      // Mount processes pending changes
      await vi.advanceTimersByTimeAsync(100)

      const callsAfterMount = mockSyncEngineInstance.pushEvent.mock.calls.length
      expect(callsAfterMount).toBeGreaterThanOrEqual(1)

      // Advance 30 seconds - should re-process
      const callsBeforeInterval = mockSyncEngineInstance.pushEvent.mock.calls.length
      await vi.advanceTimersByTimeAsync(30000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBeGreaterThan(
        callsBeforeInterval
      )

      vi.useRealTimers()
    })

    it('increments retry count when a pending change fails', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(new Error('Still failing'))

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-fail',
          type: 'create',
          eventId: 'evt-fail',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.updatePendingChangeRetry).toHaveBeenCalledWith('pc-fail')
      })
    })

    it('handles missing calendar or account for a pending change gracefully', async () => {
      // Only a pending change exists, no accounts/calendars loaded
      mockAccountStorage.getAllAccounts.mockReturnValue([])
      mockAccountStorage.getAllCalendars.mockReturnValue([])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-orphan',
          type: 'create',
          eventId: 'evt-orphan',
          calendarId: 'cal-missing',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      expect(mockAccountStorage.getPendingChanges).toHaveBeenCalled()
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
      expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()

      expect(mockSyncEngineInstance.pushEvent).not.toHaveBeenCalled()
    })

    it('cleans the interval on unmount', async () => {
      vi.useFakeTimers()

      mockAccountStorage.getPendingChanges.mockReturnValue([])

      const clearSpy = vi.spyOn(globalThis, 'clearInterval')

      const { unmount } = renderHook(() => useCalDAV())

      unmount()

      expect(clearSpy).toHaveBeenCalled()

      clearSpy.mockRestore()
      vi.useRealTimers()
    })
  })

  // -----------------------------------------------------------------------
  // removeAccount
  // -----------------------------------------------------------------------
  describe('removeAccount', () => {
    it('lets an automatic sync settle before removing its account', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([])
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      await act(async () => {
        const sync = result.current.syncAll({ active: () => true })
        const removal = result.current.removeAccount(mockAccount.id)
        expect(mockAccountStorage.deleteAccount).not.toHaveBeenCalled()
        await Promise.all([sync, removal])
      })
      expect(mockAccountStorage.deleteAccount).toHaveBeenCalledWith(mockAccount.id)
    })

    it('removes account, credentials, and associated calendars', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.removeAccount('acc-1')
      })

      expect(mockCredentials.deleteCredential).toHaveBeenCalledWith('cred-1')
      expect(mockAccountStorage.deleteCalendarsByAccountId).toHaveBeenCalledWith('acc-1')
      expect(mockAccountStorage.deleteAccount).toHaveBeenCalledWith('acc-1')
    })
  })

  // -----------------------------------------------------------------------
  // addAccount — probes once, and carries the probe's hint on failure
  // -----------------------------------------------------------------------
  describe('addAccount', () => {
    it('persists the detected protocol and connects the JMAP backend', async () => {
      mockDiscovery.probeConnection.mockResolvedValue({
        ok: true,
        protocol: 'jmap',
        resolvedUrl: 'https://calendar.test/jmap/session',
      })
      const client = await mockCalDAVClient.createCalDAVClient('fixture', {
        id: 'fixture-credential',
        serverUrl: 'https://calendar.test',
        username: 'fixture-user',
        password: 'fixture-password',
      })
      mockCalDAVClient.createCalDAVClient.mockClear()
      vi.mocked(createJmapCalendarBackend).mockResolvedValue(
        client as unknown as Awaited<ReturnType<typeof createJmapCalendarBackend>>
      )
      mockAccountStorage.saveAccount.mockReturnValue({ ...mockAccount, protocol: 'jmap' })
      const onProtocolDetected = vi.fn()
      const { result } = renderHook(() => useCalDAV())
      await act(async () => {
        await result.current.addAccount(
          'https://calendar.test',
          'fixture-user',
          'fixture-password',
          'Fixture',
          null,
          {},
          { onProtocolDetected }
        )
      })
      expect(createJmapCalendarBackend).toHaveBeenCalledWith(
        'https://calendar.test/jmap/session',
        expect.any(Object),
        null
      )
      expect(mockAccountStorage.saveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ protocol: 'jmap' })
      )
      expect(onProtocolDetected).toHaveBeenCalledWith('jmap')
      expect(mockCalDAVClient.createCalDAVClient).not.toHaveBeenCalled()
    })

    it('saves the credential against the probe-resolved URL', async () => {
      mockDiscovery.probeConnection.mockResolvedValue({
        ok: true,
        status: 207,
        resolvedUrl: 'https://caldav.example.com/dav.php',
      })
      mockAccountStorage.saveAccount.mockReturnValue(mockAccount)

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        await result.current.addAccount('https://caldav.example.com', 'user', 'pw', 'Acct')
      })

      // Probed exactly once — no separate pre-flight test.
      expect(mockDiscovery.probeConnection).toHaveBeenCalledTimes(1)
      expect(mockCredentials.saveCredentials).toHaveBeenCalledWith(
        expect.objectContaining({ serverUrl: 'https://caldav.example.com/dav.php' })
      )
    })

    it('does not store a credential if the probe succeeds but listing calendars fails', async () => {
      mockCalDAVClient.createCalDAVClient.mockResolvedValueOnce({
        fetchCalendars: vi.fn().mockRejectedValue(new Error('503 Service Unavailable')),
      } as unknown as CalDAVClient)
      const { result } = renderHook(() => useCalDAV())
      await act(async () => {
        await expect(
          result.current.addAccount('https://caldav.example.com', 'user', 'pw', 'Display')
        ).rejects.toThrow('503')
      })
      expect(mockCredentials.saveCredentials).not.toHaveBeenCalled()
      expect(mockAccountStorage.saveAccount).not.toHaveBeenCalled()
    })

    it('throws a CalDAVConnectionError carrying the probe hint', async () => {
      mockDiscovery.probeConnection.mockResolvedValue({
        ok: false,
        status: 401,
        error: 'Server returned status 401',
        hint: 'Needs an app-specific password',
      })

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        await expect(
          result.current.addAccount('https://caldav.example.com', 'user', 'bad', 'Acct')
        ).rejects.toThrow('Server returned status 401')
      })

      expect(mockCredentials.saveCredentials).not.toHaveBeenCalled()
    })

    it('does not advance cursors for a calendar with a partial initial fetch', async () => {
      const completeCalendar = {
        ...mockCalendar,
        id: 'cal-complete',
        url: 'https://caldav.example.com/cal/complete/',
        ctag: 'ctag-complete',
        syncToken: 'sync-complete',
      }
      const partialCalendar = {
        ...mockCalendar,
        id: 'cal-partial',
        url: 'https://caldav.example.com/cal/partial/',
        ctag: 'ctag-partial',
        syncToken: 'sync-partial',
      }
      mockAccountStorage.saveAccount.mockReturnValue(mockAccount)
      // The import's calendars only exist after saveCalendar.
      vi.mocked(accountStorage.getAllCalendars).mockImplementation(() =>
        vi.mocked(accountStorage.saveCalendar).mock.calls.map(([calendar]) => calendar)
      )

      const fetchEvents = vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            url === partialCalendar.url
              ? { objects: [], hadComponentFailures: true }
              : { objects: [], hadComponentFailures: false }
          )
        )
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([completeCalendar, partialCalendar]),
        fetchEvents,
      } as any)

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        await result.current.addAccount('https://caldav.example.com', 'user', 'pw', 'Acct')
      })

      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith('cal-complete', {
        syncToken: 'sync-complete',
      })
      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith('cal-complete', {
        ctag: 'ctag-complete',
      })
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-partial',
        expect.objectContaining({ syncToken: 'sync-partial' })
      )
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-partial',
        expect.objectContaining({ ctag: 'ctag-partial' })
      )
    })

    it('does not advance cursors when an initial resource cannot be parsed', async () => {
      const calendar = {
        ...mockCalendar,
        ctag: 'ctag-parse-failure',
        syncToken: 'sync-parse-failure',
      }
      mockAccountStorage.saveAccount.mockReturnValue(mockAccount)
      // The import's calendars only exist after saveCalendar.
      vi.mocked(accountStorage.getAllCalendars).mockImplementation(() =>
        vi.mocked(accountStorage.saveCalendar).mock.calls.map(([calendar]) => calendar)
      )
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([calendar]),
        fetchEvents: vi.fn().mockResolvedValue({
          objects: [
            { url: 'valid.ics', data: 'valid-data' },
            { url: 'broken.ics', data: 'broken-data' },
          ],
          hadComponentFailures: false,
        }),
      } as any)
      vi.mocked(iCalendarAdapter.parseICALDataAsyncWithStatus).mockImplementation((data) =>
        Promise.resolve({
          events: data === 'valid-data' ? [{ ...mockEvent, calendarId: calendar.id }] : [],
          hadParseFailures: data === 'broken-data',
        })
      )

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        await result.current.addAccount('https://caldav.example.com', 'user', 'pw', 'Acct')
      })

      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        calendar.id,
        expect.objectContaining({ syncToken: calendar.syncToken })
      )
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        calendar.id,
        expect.objectContaining({ ctag: calendar.ctag })
      )
    })
  })

  // -----------------------------------------------------------------------
  // updateAccount / testAccount  (issue #24)
  // -----------------------------------------------------------------------
  describe('updateAccount', () => {
    /** Mount the hook with one existing account already loaded. */
    const renderWithAccount = async (): Promise<
      ReturnType<typeof renderHook<ReturnType<typeof useCalDAV>, unknown>>
    > => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockCredentials.getCredentialById.mockResolvedValue({
        id: 'cred-1',
        serverUrl: 'https://caldav.example.com',
        username: 'user',
        password: 'stored-pw',
      })

      const rendered = renderHook(() => useCalDAV())
      await waitFor(() => expect(rendered.result.current.accounts.length).toBe(1))
      return rendered
    }

    it.each(['create', 'update', 'delete', 'move'])(
      'protects an offline %s when disabling a calendar',
      async (type) => {
        const { result } = await renderWithAccount()
        mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
        mockAccountStorage.getPendingChanges.mockReturnValue([
          {
            type,
            calendarId: type === 'move' ? 'cal-2' : 'cal-1',
            data: JSON.stringify({ sourceCalendarId: 'cal-1' }),
          },
        ])
        await act(async () => {
          await expect(
            result.current.updateAccount('acc-1', {
              name: 'Test Account',
              serverUrl: mockAccount.serverUrl,
              username: 'user',
              collections: { calendars: [] },
            })
          ).rejects.toThrow(/pending changes/)
        })
        expect(mockCredentials.updateCredential).not.toHaveBeenCalled()
        expect(mockAccountStorage.updateAccount).not.toHaveBeenCalled()
        expect(accountStorage.deleteCalendar).not.toHaveBeenCalled()
      }
    )

    it('persists nothing when the probe fails', async () => {
      mockDiscovery.probeConnection.mockResolvedValue({
        ok: false,
        status: 401,
        error: 'Server returned status 401',
      })
      const { result } = await renderWithAccount()

      await act(async () => {
        await expect(
          result.current.updateAccount('acc-1', {
            name: 'Renamed',
            serverUrl: 'https://caldav.example.com',
            username: 'user',
            password: 'wrong-pw',
          })
        ).rejects.toThrow('Server returned status 401')
      })

      expect(mockCredentials.updateCredential).not.toHaveBeenCalled()
      expect(mockAccountStorage.updateAccount).not.toHaveBeenCalled()
    })

    it('keeps the stored password when the field is left blank', async () => {
      const { result } = await renderWithAccount()

      await act(async () => {
        await result.current.updateAccount('acc-1', {
          name: 'Renamed',
          serverUrl: 'https://caldav.example.com',
          username: 'user',
        })
      })

      // The probe still needs a real password — the stored one.
      expect(mockDiscovery.probeConnection).toHaveBeenCalledWith(
        'https://caldav.example.com',
        'user',
        'stored-pw',
        null,
        'https://caldav.example.com',
        {},
        { protocol: 'caldav' }
      )
      // ...but nothing is re-encrypted.
      expect(mockCredentials.updateCredential).toHaveBeenCalledWith(
        'cred-1',
        expect.objectContaining({ password: undefined })
      )
    })

    it('does not re-fetch calendars for a name-only edit', async () => {
      const { result } = await renderWithAccount()

      await act(async () => {
        await result.current.updateAccount('acc-1', {
          name: 'Renamed',
          serverUrl: 'https://caldav.example.com',
          username: 'user',
        })
      })

      expect(mockAccountStorage.updateAccount).toHaveBeenCalledWith(
        'acc-1',
        expect.objectContaining({ name: 'Renamed' })
      )
      // syncAccount creates a client; a name-only edit must not add calendars.
      expect(mockAccountStorage.saveCalendar).not.toHaveBeenCalled()
    })

    it('reconciles calendars by url when the username changes', async () => {
      const survivor = { ...mockCalendar, id: 'cal-1' }
      const orphan = {
        ...mockCalendar,
        id: 'cal-old',
        url: 'https://caldav.example.com/cal/gone/',
      }
      const fresh = {
        ...mockCalendar,
        id: 'cal-new',
        url: 'https://caldav.example.com/cal/new/',
        name: 'New Calendar',
        ctag: 'ctag-new',
        syncToken: 'token-new',
      }

      const { result } = await renderWithAccount()
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([survivor, orphan])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([survivor, fresh]),
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
      } as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>)

      await act(async () => {
        await result.current.updateAccount('acc-1', {
          name: 'Test Account',
          serverUrl: 'https://caldav.example.com',
          username: 'different-user',
          password: 'pw',
        })
      })

      // The calendar the new principal no longer has is dropped...
      expect(mockAccountStorage.deleteCalendar).toHaveBeenCalledWith('cal-old')
      // ...the new one is added, without cursors: its events have not been
      // fetched, and holding the server's would make the sync skip it...
      expect(mockAccountStorage.saveCalendar).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'cal-new', accountId: 'acc-1', ctag: null, syncToken: null })
      )
      expect(mockAccountStorage.saveCalendar).not.toHaveBeenCalledWith(
        expect.objectContaining({ syncToken: 'token-new' })
      )
      // ...and the survivor is left alone, so its local color/visibility persist.
      expect(mockAccountStorage.saveCalendar).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: 'cal-1' })
      )
      expect(mockAccountStorage.deleteCalendar).not.toHaveBeenCalledWith('cal-1')
    })
  })

  describe('testAccount', () => {
    it('probes the stored credentials without persisting anything', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockCredentials.getCredentialById.mockResolvedValue({
        id: 'cred-1',
        serverUrl: 'https://caldav.example.com',
        username: 'user',
        password: 'stored-pw',
      })
      mockDiscovery.probeConnection.mockResolvedValue({ ok: true, status: 207 })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      let probe: Awaited<ReturnType<typeof result.current.testAccount>> | undefined
      await act(async () => {
        probe = await result.current.testAccount('acc-1')
      })

      expect(probe?.ok).toBe(true)
      expect(mockDiscovery.probeConnection).toHaveBeenCalledWith(
        'https://caldav.example.com',
        'user',
        'stored-pw',
        null,
        undefined,
        undefined,
        { protocol: 'caldav' }
      )
      expect(mockAccountStorage.updateAccount).not.toHaveBeenCalled()
    })

    it('reports a missing account instead of throwing', async () => {
      mockAccountStorage.getAccountById.mockReturnValue(undefined)

      const { result } = renderHook(() => useCalDAV())

      let probe: Awaited<ReturnType<typeof result.current.testAccount>> | undefined
      await act(async () => {
        probe = await result.current.testAccount('nope')
      })

      expect(probe).toEqual({ ok: false, protocol: 'caldav', error: 'Account not found' })
    })
  })

  // -----------------------------------------------------------------------
  // syncAccount
  // -----------------------------------------------------------------------
  describe('syncAccount', () => {
    it('resyncAll waits out an in-flight sync before clearing the cursors', async () => {
      // A sync that started before the reset re-commits the cursors it read,
      // which made "Resync accounts" a silent no-op ("skipped, ctag unchanged")
      // and left resources it never fetched missing. The reset must happen
      // only once no sync is running.
      // The project's TS lib predates Promise.withResolvers.
      let resolveFirstFetch: (calendars: unknown[]) => void = () => {}
      const firstFetch = new Promise<unknown[]>((resolve) => {
        resolveFirstFetch = resolve
      })
      const fetchCalendars = vi
        .fn()
        .mockImplementationOnce(() => firstFetch)
        .mockResolvedValue([mockCalendar])

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars,
        fetchEvents: vi.fn().mockResolvedValue([]),
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
      } as unknown as CalDAVClient)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))

      let inFlight: Promise<void> | undefined
      act(() => {
        inFlight = result.current.syncAccount('acc-1')
      })
      await waitFor(() => expect(fetchCalendars).toHaveBeenCalledTimes(1))

      let resync: Promise<void> | undefined
      act(() => {
        resync = result.current.resyncAll()
      })
      // Let the resync reach its wait. Clearing here would be the bug.
      await Promise.resolve()
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith('cal-1', {
        syncToken: null,
        ctag: null,
      })

      await act(async () => {
        resolveFirstFetch([mockCalendar])
        await inFlight
        await resync
      })

      const cursorReset = mockAccountStorage.updateCalendar.mock.calls.findIndex(
        ([, updates]) => updates.syncToken === null && updates.ctag === null
      )
      expect(cursorReset).toBeGreaterThanOrEqual(0)
      expect(fetchCalendars).toHaveBeenCalledTimes(2)
      expect(mockAccountStorage.updateCalendar.mock.invocationCallOrder[cursorReset]).toBeLessThan(
        fetchCalendars.mock.invocationCallOrder[1]
      )
    })

    it('skips sync when account is not found in storage', async () => {
      mockAccountStorage.getAccountById.mockReturnValue(undefined)

      const { result } = renderHook(() => useCalDAV())

      await act(async () => {
        await result.current.syncAccount('non-existent')
      })

      // Should return early without creating a client
      expect(mockCalDAVClient.createCalDAVClient).not.toHaveBeenCalled()
    })

    it('sets syncState to error when credentials are missing', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockCredentials.getCredentialById.mockReturnValue(undefined)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.syncAccount('acc-1')).rejects.toThrow('Credentials not found')
      })

      expect(result.current.syncState.status).toBe('error')
      expect(result.current.syncState.error).toBe('Credentials not found')
    })

    it('discovers new remote calendars and syncs their events', async () => {
      const newCalendar = {
        ...mockCalendar,
        id: 'cal-2',
        url: 'https://caldav.example.com/cal/new/',
        name: 'New Calendar',
        isDefault: false,
        supportedComponents: ['VEVENT'] as const,
      }
      const fetchEvents = vi.fn().mockResolvedValue([])

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar, newCalendar]),
        fetchEvents,
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
      } as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      expect(mockAccountStorage.saveCalendar).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'cal-2', accountId: 'acc-1' })
      )
      expect(useCalendarStore.getState().calendars).toContainEqual(
        expect.objectContaining({ id: 'cal-2', name: 'New Calendar' })
      )
      expect(fetchEvents).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/new/',
        expect.any(String),
        expect.any(String),
        true
      )
    })

    it.each([
      ['keeps a local color while the server color is unchanged', '#4285F4', false],
      ['takes a color that another client set on the server', '#FF5722', true],
    ])('%s', async (_name, serverColor, adopted) => {
      const storedCalendar = { ...mockCalendar, color: '#EA4335', serverColor: '#4285F4' }

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([storedCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([storedCalendar])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([{ ...mockCalendar, color: serverColor }]),
        fetchEvents: vi.fn().mockResolvedValue([]),
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
      } as unknown as CalDAVClient)

      const { result } = renderHook(() => useCalDAV())
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const written = mockAccountStorage.updateCalendar.mock.calls
        .map(([, updates]) => updates)
        .find((updates) => updates.serverColor !== undefined)
      expect(written?.serverColor).toBe(serverColor)
      expect(written?.color).toBe(adopted ? serverColor : undefined)
    })

    it('refreshes remote calendar metadata while preserving local preferences', async () => {
      const storedCalendar = {
        ...mockCalendar,
        name: 'Old calendar name',
        color: '#4285F4',
        isVisible: false,
        supportedComponents: ['VEVENT'] as const,
      }
      const serverCalendar = {
        ...storedCalendar,
        name: 'Renamed remotely',
        color: '#FF5722',
        supportedComponents: ['VEVENT', 'VTODO'] as const,
      }

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([storedCalendar])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([storedCalendar])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([serverCalendar]),
        fetchEvents: vi.fn().mockResolvedValue([]),
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
      } as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() =>
        expect(useCalendarStore.getState().calendars).toContainEqual(
          expect.objectContaining({ id: 'cal-1', name: 'Old calendar name' })
        )
      )

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const updates = {
        name: 'Renamed remotely',
        color: '#FF5722',
        supportedComponents: ['VEVENT', 'VTODO'],
      }
      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith('cal-1', {
        ...updates,
        serverColor: '#FF5722',
      })
      expect(useCalendarStore.getState().calendars).toContainEqual(
        expect.objectContaining({ ...updates, id: 'cal-1', isVisible: false, isDefault: true })
      )
    })
  })

  // -----------------------------------------------------------------------
  // Phase 4 step 5: resource-level incremental reconciliation
  // -----------------------------------------------------------------------
  describe('incremental sync (RFC 6578)', () => {
    const STORED: CalDAVCalendar = {
      ...mockCalendar,
      ctag: 'ctag-old',
      taskStatusVersion: 1,
      syncToken: 'http://example.com/ns/sync/100',
    }

    /** A calendar the server reports as changed since our stored cursors. */
    const SERVER_CHANGED = { ...STORED, ctag: 'ctag-new', syncToken: 'ignored-by-caller' }

    function seedEvent(id: string, resourceHref: string): void {
      useCalendarStore.getState().addEvent({
        id,
        uid: id,
        calendarId: 'cal-1',
        title: id,
        start: '2025-06-01T10:00:00.000Z',
        end: '2025-06-01T11:00:00.000Z',
        isAllDay: false,
        resourceHref,
      })
    }

    function mockClient(overrides: Record<string, unknown>): {
      fetchEvents: ReturnType<typeof vi.fn>
      syncCollection: ReturnType<typeof vi.fn>
      fetchResourceByHref: ReturnType<typeof vi.fn>
    } {
      // A test may install several clients one after another and expect each
      // sync to connect to the newest; the pool would hand back the first.
      resetBackendPool()
      const client = {
        fetchCalendars: vi.fn().mockResolvedValue([SERVER_CHANGED]),
        fetchEvents: vi.fn().mockResolvedValue([]),
        syncCollection: vi
          .fn()
          .mockResolvedValue({ changes: [], newSyncToken: null, tokenInvalidated: false }),
        fetchResourceByHref: vi.fn().mockResolvedValue(null),
        createEvent: vi.fn(),
        updateEvent: vi.fn(),
        deleteEvent: vi.fn(),
        ...overrides,
      }
      mockCalDAVClient.createCalDAVClient.mockResolvedValue(
        client as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>
      )
      return client as unknown as {
        fetchEvents: ReturnType<typeof vi.fn>
        syncCollection: ReturnType<typeof vi.fn>
        fetchResourceByHref: ReturnType<typeof vi.fn>
      }
    }

    function seedAccount(stored = STORED): void {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([stored])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([stored])
    }

    async function runSync(): Promise<void> {
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })
    }

    it('recovers cancellations once even when an old cursor has an unchanged ctag', async () => {
      const legacy = {
        ...STORED,
        taskStatusVersion: undefined,
        supportedComponents: ['VTODO'] as CalDAVCalendar['supportedComponents'],
      }
      seedAccount(legacy)
      const client = mockClient({ fetchCalendars: vi.fn().mockResolvedValue([legacy]) })
      await runSync()
      expect(client.fetchEvents).toHaveBeenCalled()
      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith(legacy.id, {
        taskStatusVersion: 1,
      })
    })

    it('does not advance task recovery or cursors when the cache cannot be saved', async () => {
      const cache = await import('@/lib/cacheStorage')
      const saved = vi.spyOn(cache, 'isCacheSaved').mockResolvedValue(false)
      try {
        const legacy = {
          ...STORED,
          taskStatusVersion: undefined,
          supportedComponents: ['VTODO'] as CalDAVCalendar['supportedComponents'],
        }
        seedAccount(legacy)
        mockClient({ fetchCalendars: vi.fn().mockResolvedValue([SERVER_CHANGED]) })
        await runSync()
        expect(saved).toHaveBeenCalledWith('calino-storage')
        for (const field of ['taskStatusVersion', 'syncToken', 'ctag']) {
          expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
            legacy.id,
            expect.objectContaining({ [field]: expect.anything() })
          )
        }
      } finally {
        saved.mockRestore()
      }
    })

    it('makes no per-calendar fetch when the ctag is unchanged', async () => {
      seedAccount()
      const client = mockClient({
        fetchCalendars: vi.fn().mockResolvedValue([{ ...STORED, ctag: 'ctag-old' }]),
      })

      await runSync()

      expect(client.syncCollection).not.toHaveBeenCalled()
      expect(client.fetchEvents).not.toHaveBeenCalled()
    })

    it('logs which path each calendar took, so a silent sync can be told from a skipped one', async () => {
      // The skip branch is defined by the network traffic it does NOT make.
      // Without a log line, "skipped correctly" and "failed to do anything"
      // look identical from the console, which is the only place a user
      // verifying a sync can see.
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      try {
        seedAccount()
        mockClient({ fetchCalendars: vi.fn().mockResolvedValue([{ ...STORED, ctag: 'ctag-old' }]) })
        await runSync()
        expect(log.mock.calls.map((call) => String(call[0]))).toContainEqual(
          expect.stringContaining('skipped, ctag unchanged')
        )

        log.mockClear()
        seedAccount({ ...STORED, syncToken: null })
        mockClient({ fetchCalendars: vi.fn().mockResolvedValue([SERVER_CHANGED]) })
        await runSync()
        expect(log.mock.calls.map((call) => String(call[0]))).toContainEqual(
          expect.stringContaining('full listing (no stored sync token)')
        )

        log.mockClear()
        seedAccount()
        mockClient({
          syncCollection: vi.fn().mockResolvedValue({
            changes: [
              { href: 'https://caldav.example.com/cal/main/a.ics', etag: '"a"', status: 'changed' },
              { href: 'https://caldav.example.com/cal/main/b.ics', etag: null, status: 'removed' },
            ],
            newSyncToken: 'http://example.com/ns/sync/200',
            tokenInvalidated: false,
          }),
          fetchResourceByHref: vi.fn().mockResolvedValue(null),
        })
        await runSync()
        expect(log.mock.calls.map((call) => String(call[0]))).toContainEqual(
          expect.stringContaining('incremental sync, 1 changed, 1 removed')
        )
      } finally {
        log.mockRestore()
      }
    })

    it('does not skip on an unchanged ctag when no sync token is stored', async () => {
      // A ctag match is only trustworthy alongside a cursor proving some
      // earlier pass actually reconciled this collection.
      seedAccount({ ...STORED, syncToken: null })
      const client = mockClient({
        fetchCalendars: vi.fn().mockResolvedValue([{ ...STORED, ctag: 'ctag-old' }]),
      })

      await runSync()

      expect(client.fetchEvents).toHaveBeenCalled()
    })

    it('fetches only the changed resource, by href, and never the time window', async () => {
      seedAccount()
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([
        {
          id: 'evt-remote',
          uid: 'evt-remote',
          calendarId: 'cal-1',
          // Deliberately outside the sync window a fetchEvents query would use.
          title: 'Far future',
          start: '2099-01-01T10:00:00.000Z',
          end: '2099-01-01T11:00:00.000Z',
          isAllDay: false,
        },
      ])
      const client = mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [
            {
              href: 'https://caldav.example.com/cal/main/far.ics',
              etag: '"e1"',
              status: 'changed',
            },
          ],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
        fetchResourceByHref: vi.fn().mockResolvedValue({
          url: 'https://caldav.example.com/cal/main/far.ics',
          data: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
          etag: '"e1"',
        }),
      })

      await runSync()

      expect(client.syncCollection).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/',
        'http://example.com/ns/sync/100'
      )
      expect(client.fetchResourceByHref).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/far.ics'
      )
      expect(client.fetchEvents).not.toHaveBeenCalled()
      expect(useCalendarStore.getState().events).toContainEqual(
        expect.objectContaining({ id: 'evt-remote', title: 'Far future' })
      )
      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith('cal-1', {
        syncToken: 'http://example.com/ns/sync/200',
      })
    })

    it('bounds changed-resource GETs at 3 and still reconciles in REPORT order', async () => {
      seedAccount()
      const hrefs = Array.from(
        { length: 9 },
        (_, i) => `https://caldav.example.com/cal/main/evt-${i}.ics`
      )
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockImplementation((data: string) => [
        {
          id: data,
          uid: data,
          calendarId: 'cal-1',
          title: data,
          start: '2025-06-01T10:00:00.000Z',
          end: '2025-06-01T11:00:00.000Z',
          isAllDay: false,
        },
      ])

      let active = 0
      let peak = 0
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: hrefs.map((href) => ({ href, etag: '"e"', status: 'changed' })),
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
        fetchResourceByHref: vi.fn().mockImplementation(async (href: string) => {
          active++
          peak = Math.max(peak, active)
          // Later hrefs finish first, so a fan-out that preserved completion
          // order rather than input order would reconcile backwards.
          await new Promise((r) => setTimeout(r, 20 - hrefs.indexOf(href)))
          active--
          return { url: href, data: href, etag: '"e"' }
        }),
      })

      await runSync()

      expect(peak).toBe(3)
      expect(vi.mocked(iCalendarAdapter.parseICALData).mock.calls.map((c) => c[0])).toEqual(hrefs)
    })

    it('removes the local components of a tombstoned resource and leaves the rest alone', async () => {
      seedAccount()
      seedEvent('evt-gone', 'https://caldav.example.com/cal/main/gone.ics')
      seedEvent('evt-kept', 'https://caldav.example.com/cal/main/kept.ics')
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([])
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [
            { href: 'https://caldav.example.com/cal/main/gone.ics', etag: null, status: 'removed' },
          ],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
      })

      await runSync()

      const ids = useCalendarStore.getState().events.map((e) => e.id)
      expect(ids).not.toContain('evt-gone')
      // Not named by the REPORT, so this sync says nothing about it.
      expect(ids).toContain('evt-kept')
    })

    it('matches a tombstone whose href arrives server-relative', async () => {
      seedAccount()
      seedEvent('evt-gone', 'https://caldav.example.com/cal/main/gone.ics')
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([])
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [{ href: '/cal/main/gone.ics', etag: null, status: 'removed' }],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
      })

      await runSync()

      expect(useCalendarStore.getState().events.map((e) => e.id)).not.toContain('evt-gone')
    })

    it('does not advance the sync token when a changed resource cannot be fetched', async () => {
      seedAccount()
      seedEvent('evt-kept', 'https://caldav.example.com/cal/main/boom.ics')
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [
            {
              href: 'https://caldav.example.com/cal/main/boom.ics',
              etag: '"e"',
              status: 'changed',
            },
          ],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
        fetchResourceByHref: vi.fn().mockRejectedValue(new Error('502')),
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      await act(async () => {
        await expect(result.current.syncAccount('acc-1')).rejects.toThrow(/finished with errors/)
      })

      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-1',
        expect.objectContaining({ syncToken: 'http://example.com/ns/sync/200' })
      )
      // A fetch failure is not a deletion.
      expect(useCalendarStore.getState().events.map((e) => e.id)).toContain('evt-kept')
    })

    it('does not advance the cursors when a changed resource fails to parse', async () => {
      seedAccount()
      seedEvent('evt-kept', 'https://caldav.example.com/cal/main/bad.ics')
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      // A body that yields no components: unreadable, not deleted.
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([])
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [
            { href: 'https://caldav.example.com/cal/main/bad.ics', etag: '"e"', status: 'changed' },
          ],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
        fetchResourceByHref: vi.fn().mockResolvedValue({
          url: 'https://caldav.example.com/cal/main/bad.ics',
          data: 'BEGIN:VCALENDAR\r\ngarbage\r\nEND:VCALENDAR',
        }),
      })

      await runSync()

      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-1',
        expect.objectContaining({ syncToken: 'http://example.com/ns/sync/200' })
      )
      expect(useCalendarStore.getState().events.map((e) => e.id)).toContain('evt-kept')
    })

    it('falls back to a full listing when the server rejects the stored token', async () => {
      seedAccount()
      const client = mockClient({
        fetchCalendars: vi
          .fn()
          .mockResolvedValue([{ ...SERVER_CHANGED, syncToken: 'http://example.com/ns/sync/300' }]),
        syncCollection: vi
          .fn()
          .mockResolvedValue({ changes: [], newSyncToken: null, tokenInvalidated: true }),
      })

      await runSync()

      expect(client.fetchEvents).toHaveBeenCalledWith(
        'https://caldav.example.com/cal/main/',
        expect.any(String),
        expect.any(String),
        true
      )
      // The replacement cursor comes from this cycle's PROPFIND, and only
      // after the full listing was reconciled.
      expect(mockAccountStorage.updateCalendar).toHaveBeenCalledWith('cal-1', {
        syncToken: 'http://example.com/ns/sync/300',
      })
    })

    it('uses the full-listing path when the server exposes no sync token', async () => {
      seedAccount({ ...STORED, ctag: null, syncToken: null })
      const client = mockClient({
        fetchCalendars: vi.fn().mockResolvedValue([{ ...STORED, ctag: null, syncToken: null }]),
      })

      await runSync()

      expect(client.syncCollection).not.toHaveBeenCalled()
      expect(client.fetchEvents).toHaveBeenCalled()
    })

    it('does not let an incremental change overwrite a pending local edit', async () => {
      seedAccount()
      seedEvent('evt-1', 'https://caldav.example.com/cal/main/evt-1.ics')
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-1',
          type: 'update',
          eventId: 'evt-1',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          createdAt: new Date().toISOString(),
          retryCount: 0,
        },
      ])
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([
        {
          id: 'evt-1',
          uid: 'evt-1',
          calendarId: 'cal-1',
          title: 'Remote wins?',
          start: '2025-06-01T10:00:00.000Z',
          end: '2025-06-01T11:00:00.000Z',
          isAllDay: false,
        },
      ])
      mockClient({
        syncCollection: vi.fn().mockResolvedValue({
          changes: [
            {
              href: 'https://caldav.example.com/cal/main/evt-1.ics',
              etag: '"e"',
              status: 'changed',
            },
          ],
          newSyncToken: 'http://example.com/ns/sync/200',
          tokenInvalidated: false,
        }),
        fetchResourceByHref: vi.fn().mockResolvedValue({
          url: 'https://caldav.example.com/cal/main/evt-1.ics',
          data: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
        }),
      })

      await runSync()

      expect(useCalendarStore.getState().events.find((e) => e.id === 'evt-1')?.title).toBe('evt-1')
    })
  })

  // -----------------------------------------------------------------------
  // syncAll
  // -----------------------------------------------------------------------
  describe('syncAll', () => {
    it.each(['Off', 'narrow', 'locked', 'cancelled'])(
      'handles a slow automatic sweep when %s',
      async (mode) => {
        const accounts = [mockAccount, { ...mockAccount, id: 'second' }]
        mockAccountStorage.getAllAccounts.mockReturnValue(accounts)
        mockAccountStorage.getAccountById.mockImplementation((id) =>
          accounts.find((a) => a.id === id)
        )
        const { result } = renderHook(() => useCalDAV())
        await waitFor(() => expect(result.current.accounts).toHaveLength(2))
        let release!: () => void
        const slow = new Promise<void>((resolve) => {
          release = resolve
        })
        const second = {
          ...mockCalendar,
          accountId: 'second',
          id: 'cal-2',
          url: mockCalendar.url + 'second/',
        }
        mockAccountStorage.getCalendarsByAccountId.mockImplementation((id) => [
          id === mockAccount.id ? mockCalendar : second,
        ])
        const fetchEvents = vi
          .fn()
          .mockResolvedValueOnce(slow.then(() => []))
          .mockResolvedValue([])
        mockCalDAVClient.createCalDAVClient.mockResolvedValue({
          fetchEvents,
          fetchCalendars: vi.fn().mockResolvedValue([]),
        } as unknown as Awaited<ReturnType<typeof CalDAVClientModule.createCalDAVClient>>)
        const previous = useConfigStore.getState().runtimeSignIn
        try {
          await act(async () => {
            let enabled = true
            const automatic = result.current.syncAll({
              active: () => enabled,
              accountIds: mode === 'narrow' ? [mockAccount.id] : undefined,
            })
            await waitFor(() => expect(fetchEvents).toHaveBeenCalledTimes(1))
            const manual = mode === 'cancelled' ? automatic : result.current.syncAll()
            enabled = mode === 'narrow'
            if (mode === 'locked') useConfigStore.setState({ runtimeSignIn: 'required' })
            expect(mockAccountStorage.updateAccountLastSync).not.toHaveBeenCalled()
            release()
            const [, outcome] = await Promise.allSettled([automatic, manual])
            expect(outcome.status).toBe(
              mode === 'locked' || mode === 'cancelled' ? 'rejected' : 'fulfilled'
            )
          })
          expect(fetchEvents.mock.calls.map(([url]) => url)).toEqual(
            mode === 'locked' || mode === 'cancelled'
              ? [mockCalendar.url]
              : [mockCalendar.url, second.url]
          )
        } finally {
          useConfigStore.setState({ runtimeSignIn: previous })
        }
      }
    )

    it('shares the entire automatic sweep with concurrent manual and display requests', async () => {
      const accounts = [mockAccount, { ...mockAccount, id: 'second' }]
      mockAccountStorage.getAllAccounts.mockReturnValue(accounts)
      mockAccountStorage.getAccountById.mockImplementation((id) =>
        accounts.find((a) => a.id === id)
      )
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([])
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(2))
      await act(async () => {
        const automatic = result.current.syncAll({ active: () => true })
        await Promise.all([automatic, result.current.syncAll()])
      })
      expect(mockAccountStorage.updateAccountLastSync).toHaveBeenCalledTimes(2)
    })

    it('preserves manual sync of local accounts when runtime configuration is unavailable', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([])
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      const previous = useConfigStore.getState().runtimeConfigFailed
      try {
        useConfigStore.setState({ runtimeConfigFailed: true })
        await act(async () => {
          await result.current.syncAll()
        })
        expect(
          mockAccountStorage.updateAccountLastSync.mock.calls.map((call) => call[0])
        ).toContain(mockAccount.id)
      } finally {
        useConfigStore.setState({ runtimeConfigFailed: previous })
      }
    })

    it('syncs all accounts', async () => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([])

      const { result } = renderHook(() => useCalDAV())
      // Wait for mount effect
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAll()
      })

      expect(mockAccountStorage.updateAccountLastSync).toHaveBeenCalled()
    })
  })

  describe('remote calendar deletions', () => {
    it('removes a calendar deleted by another CalDAV client before fetching events', async () => {
      const deletedCalendar = {
        ...mockCalendar,
        id: 'cal-deleted',
        url: 'https://caldav.example.com/cal/deleted/',
        name: 'Deleted elsewhere',
      }
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar, deletedCalendar])
      const fetchEvents = vi.fn().mockResolvedValue([])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
        fetchEvents,
      } as any)
      act(() => {
        useCalendarStore.getState().addCalendar({
          id: deletedCalendar.id,
          name: deletedCalendar.name,
          color: deletedCalendar.color,
          isVisible: true,
          isDefault: false,
          showTasksInViews: true,
        })
        useCalendarStore.getState().addEvent({
          id: 'event-in-deleted-calendar',
          calendarId: deletedCalendar.id,
          title: 'Removed with calendar',
          start: '2025-06-01T10:00:00',
          end: '2025-06-01T11:00:00',
          isAllDay: false,
        })
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      await act(async () => {
        await result.current.syncAccount(mockAccount.id)
      })

      expect(mockAccountStorage.deleteCalendar).toHaveBeenCalledWith(deletedCalendar.id)
      expect(fetchEvents).toHaveBeenCalledWith(
        mockCalendar.url,
        expect.any(String),
        expect.any(String),
        true
      )
      expect(fetchEvents).not.toHaveBeenCalledWith(
        deletedCalendar.url,
        expect.any(String),
        expect.any(String),
        true
      )
      expect(
        useCalendarStore.getState().calendars.find((c) => c.id === deletedCalendar.id)
      ).toBeUndefined()
      expect(
        useCalendarStore.getState().events.find((e) => e.calendarId === deletedCalendar.id)
      ).toBeUndefined()
    })
  })

  // -----------------------------------------------------------------------
  // Remote deletions
  // -----------------------------------------------------------------------
  describe('remote deletions', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
    })

    it('deletes events and tasks that are absent from the authoritative server listing', async () => {
      // Add local events to the store
      const localEvent1: CalendarEvent = {
        id: 'local-evt-1',
        calendarId: 'cal-1',
        title: 'Local Event 1',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
      }
      const localEvent2: CalendarEvent = {
        id: 'local-evt-2',
        calendarId: 'cal-1',
        title: 'Local Task 2',
        start: '2025-06-02T10:00:00',
        end: '2025-06-02T11:00:00',
        isAllDay: false,
        type: 'task',
      }
      act(() => {
        useCalendarStore.getState().addEvent(localEvent1)
        useCalendarStore.getState().addEvent(localEvent2)
      })

      // The server collection no longer contains either local item.
      const serverEvent: CalendarEvent = {
        id: 'server-evt-1',
        calendarId: 'cal-1',
        title: 'Server Event',
        start: '2025-06-03T10:00:00',
        end: '2025-06-03T11:00:00',
        isAllDay: false,
        sequence: 0,
      }

      // Mock parseICALData to return the server event
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      // Configure fetchEvents to return event data so parseICALData gets called
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // Both local items must disappear, while the remote event is imported.
      const store = useCalendarStore.getState()
      expect(store.events.find((e) => e.id === 'local-evt-1')).toBeUndefined()
      expect(store.events.find((e) => e.id === 'local-evt-2')).toBeUndefined()

      // The server event should have been added
      expect(store.events.find((e) => e.id === 'server-evt-1')).toBeDefined()
    })

    it('retains events and cursors when a component query failed', async () => {
      const storedCalendar = {
        ...mockCalendar,
        ctag: 'ctag-old',
        syncToken: 'sync-old',
      }
      const serverCalendar = {
        ...storedCalendar,
        ctag: 'ctag-new',
        syncToken: 'sync-new',
      }
      mockAccountStorage.getAllCalendars.mockReturnValue([storedCalendar])
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([storedCalendar])
      act(() => {
        useCalendarStore.getState().addEvent({ ...mockEvent, id: 'local-kept' })
      })
      const serverEvent = { ...mockEvent, id: 'server-evt-1', title: 'From server' }
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue({
          objects: [{ url: 'https://...', data: 'ical-data', etag: 'etag1' }],
          hadComponentFailures: true,
        }),
        fetchCalendars: vi.fn().mockResolvedValue([serverCalendar]),
        syncCollection: vi.fn().mockResolvedValue({
          changes: [],
          newSyncToken: null,
          tokenInvalidated: true,
        }),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const ids = useCalendarStore.getState().events.map((e) => e.id)
      expect(ids).toContain('local-kept')
      expect(ids).toContain('server-evt-1')
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-1',
        expect.objectContaining({ syncToken: 'sync-new' })
      )
      expect(mockAccountStorage.updateCalendar).not.toHaveBeenCalledWith(
        'cal-1',
        expect.objectContaining({ ctag: 'ctag-new' })
      )
    })

    it('keeps local changes that are still waiting to be pushed', async () => {
      act(() => {
        useCalendarStore.getState().addEvent(mockEvent)
      })
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pending-create',
          type: 'create',
          eventId: mockEvent.id,
          calendarId: mockCalendar.id,
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      expect(useCalendarStore.getState().events.find((e) => e.id === mockEvent.id)).toBeDefined()
    })

    it('keeps reconciling the rest of a calendar when one resource cannot be parsed (#228)', async () => {
      const stillThere: CalendarEvent = {
        ...mockEvent,
        id: 'still-there',
        resourceHref: 'valid.ics',
      }
      const goneRemotely: CalendarEvent = {
        ...mockEvent,
        id: 'gone-remotely',
        resourceHref: 'gone.ics',
      }
      const unreadable: CalendarEvent = {
        ...mockEvent,
        id: 'unreadable',
        resourceHref: 'broken.ics',
      }
      act(() => {
        const store = useCalendarStore.getState()
        store.addEvent(stillThere)
        store.addEvent(goneRemotely)
        store.addEvent(unreadable)
      })

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([
          { url: 'valid.ics', data: 'valid-data' },
          { url: 'broken.ics', data: 'broken-data' },
        ]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)
      vi.mocked(iCalendarAdapter.parseICALDataAsyncWithStatus).mockImplementation((data) =>
        Promise.resolve({
          events: data === 'valid-data' ? [stillThere] : [],
          hadParseFailures: data === 'broken-data',
        })
      )

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // The event whose resource vanished from the server is reconciled away,
      // while the one stored in the unreadable resource is left alone.
      const ids = useCalendarStore.getState().events.map((e) => e.id)
      expect(ids).toContain('still-there')
      expect(ids).toContain('unreadable')
      expect(ids).not.toContain('gone-remotely')
    })

    it('retains a task marked cancelled by another CalDAV client', async () => {
      const localTask: CalendarEvent = {
        id: 'cancelled-task',
        calendarId: 'cal-1',
        title: 'Cancelled elsewhere',
        start: '2025-06-02T10:00:00',
        end: '2025-06-02T11:00:00',
        isAllDay: false,
        type: 'task',
      }
      act(() => {
        useCalendarStore.getState().addEvent(localTask)
      })
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([
        { ...localTask, completed: false, taskStatus: 'CANCELLED' },
      ])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([{ url: 'https://...', data: 'ical-data' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      expect(
        useCalendarStore.getState().events.find((e) => e.id === localTask.id)?.taskStatus
      ).toBe('CANCELLED')
    })

    it('still adds events returned by the server', async () => {
      const serverEvent: CalendarEvent = {
        id: 'server-new',
        calendarId: 'cal-1',
        title: 'New from Server',
        start: '2025-06-10T10:00:00',
        end: '2025-06-10T11:00:00',
        isAllDay: false,
        sequence: 0,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      expect(store.events.find((e) => e.id === 'server-new')).toBeDefined()
    })

    it('preserves the server resource URL and etag on imported events', async () => {
      const serverEvent: CalendarEvent = { ...mockEvent, id: 'remote-uid' }
      const resourceHref = `${mockCalendar.url}server-generated.ics`
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: resourceHref, data: 'ical-data', etag: '"remote-etag"' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))
      await act(async () => result.current.syncAccount(mockAccount.id))

      expect(
        useCalendarStore.getState().events.find((event) => event.id === serverEvent.id)
      ).toMatchObject({
        resourceHref,
        etag: '"remote-etag"',
      })
    })
  })

  // -----------------------------------------------------------------------
  // Issue 22: Duplicate UIDs across independent resources corrupt the store
  //
  // Radicale enforces UID uniqueness (rejects the second PUT), so this data
  // can only originate from a lenient server (Baikal/sabre-dav). We replay
  // exactly what such a server returns: two resources with distinct hrefs
  // whose events share one UID.
  // -----------------------------------------------------------------------
  describe('Issue 22: duplicate UID across independent resources', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
    })

    const eventA: CalendarEvent = {
      id: 'collision-test-0001',
      calendarId: 'cal-1',
      title: 'Event A',
      start: '2024-04-02',
      end: '2024-04-03',
      isAllDay: true,
      rruleString: 'FREQ=YEARLY',
    }
    const eventB: CalendarEvent = {
      id: 'collision-test-0001',
      calendarId: 'cal-1',
      title: 'Event B',
      start: '2024-09-15',
      end: '2024-09-16',
      isAllDay: true,
      rruleString: 'FREQ=YEARLY',
    }

    const wireCollidingServer = async (): Promise<void> => {
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      // parseICALData returns the event matching each resource's raw data.
      vi.mocked(iCalendarAdapter.parseICALData).mockImplementation((data: string) =>
        data === 'DATA_A' ? [eventA] : [eventB]
      )
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([
          { url: 'https://caldav.example.com/cal/main/event-a.ics', data: 'DATA_A', etag: 'e1' },
          { url: 'https://caldav.example.com/cal/main/event-b.ics', data: 'DATA_B', etag: 'e2' },
        ]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)
    }

    it('keeps exactly one event and records a data issue instead of overwriting', async () => {
      await wireCollidingServer()

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      // Only one event survives (not collapsed unstably, not duplicated).
      const collided = store.events.filter((e) => e.id === 'collision-test-0001')
      expect(collided).toHaveLength(1)
      // Deterministic keep: event-a.ics sorts before event-b.ics.
      expect(collided[0].title).toBe('Event A')

      // The collision is surfaced as a data issue listing both resources.
      expect(store.duplicateUidIssues).toHaveLength(1)
      const issue = store.duplicateUidIssues[0]
      expect(issue.uid).toBe('collision-test-0001')
      expect(issue.resources).toHaveLength(2)
      expect(issue.resources.find((r) => r.kept)?.title).toBe('Event A')
      expect(issue.resources.find((r) => !r.kept)?.title).toBe('Event B')
    })

    it('keeps background issue summaries quiet and reports them on manual sync', async () => {
      await wireCollidingServer()
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts).toHaveLength(1))
      const previous = useCalendarStore.getState().brokenEvents
      useCalendarStore.setState({
        brokenEvents: [{ event: eventA, reason: 'invalid', detectedAt: '2024-01-01' }],
      })
      try {
        await act(async () => {
          await result.current.syncAll({ active: () => true })
          await result.current.syncAll({ active: () => true })
        })
        expect(useCalendarStore.getState().duplicateUidIssues).toHaveLength(1)
        expect(showBrokenEventsNotification).not.toHaveBeenCalled()
        expect(showDuplicateUidNotification).not.toHaveBeenCalled()
        await act(() => result.current.syncAll())
        expect(showBrokenEventsNotification).toHaveBeenCalledWith(1)
        expect(showDuplicateUidNotification).toHaveBeenCalledWith(1)
      } finally {
        useCalendarStore.setState({ brokenEvents: previous })
      }
    })

    it('stays stable across repeated syncs (no flip-flop, no duplicate issues)', async () => {
      await wireCollidingServer()

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })
      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      const collided = store.events.filter((e) => e.id === 'collision-test-0001')
      expect(collided).toHaveLength(1)
      expect(collided[0].title).toBe('Event A')
      // Issues are re-derived each sync, so no accumulation.
      expect(store.duplicateUidIssues).toHaveLength(1)
    })
  })

  // -----------------------------------------------------------------------
  // Bug 22: Ask conflict resolution silently overwrites
  // -----------------------------------------------------------------------
  describe('Bug 22: ask conflict resolution should not auto-update', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])

      // Set conflict resolution to 'ask'
      useSettingsStore.getState().updateSettings({
        conflictResolution: 'ask',
      })
    })

    it('does not overwrite local event when server has higher sequence', async () => {
      // Local event with lower sequence
      const localEvent: CalendarEvent = {
        id: 'evt-conflict',
        calendarId: 'cal-1',
        title: 'Local Title',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 1,
      }
      act(() => {
        useCalendarStore.getState().addEvent(localEvent)
      })

      // Server event with higher sequence
      const serverEvent: CalendarEvent = {
        id: 'evt-conflict',
        calendarId: 'cal-1',
        title: 'Server Title',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 3,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // Local event should NOT be overwritten
      const store = useCalendarStore.getState()
      const evt = store.events.find((e) => e.id === 'evt-conflict')
      expect(evt?.title).toBe('Local Title')
      expect(evt?.sequence).toBe(1)
    })

    it('does not overwrite local event when local has higher sequence', async () => {
      const localEvent: CalendarEvent = {
        id: 'evt-conflict-2',
        calendarId: 'cal-1',
        title: 'Local Title 2',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 5,
      }
      act(() => {
        useCalendarStore.getState().addEvent(localEvent)
      })

      const serverEvent: CalendarEvent = {
        id: 'evt-conflict-2',
        calendarId: 'cal-1',
        title: 'Server Title 2',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 2,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      const evt = store.events.find((e) => e.id === 'evt-conflict-2')
      expect(evt?.title).toBe('Local Title 2')
      expect(evt?.sequence).toBe(5)
    })

    it('stores conflict info in syncState for UI display', async () => {
      const localEvent: CalendarEvent = {
        id: 'evt-cf',
        calendarId: 'cal-1',
        title: 'Conflict Me',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 1,
      }
      act(() => {
        useCalendarStore.getState().addEvent(localEvent)
      })

      const serverEvent: CalendarEvent = {
        id: 'evt-cf',
        calendarId: 'cal-1',
        title: 'Server Version',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 3,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // Should have a conflict entry in syncState
      expect(result.current.syncState.conflicts).toHaveLength(1)
      expect(result.current.syncState.conflicts[0].eventId).toBe('evt-cf')
      expect(result.current.syncState.conflicts[0].resolution).toBe('ask')
      expect(result.current.syncState.conflicts[0].localVersion).toBeDefined()
      expect(result.current.syncState.conflicts[0].serverVersion).toBeDefined()
    })

    it('still adds new server events when conflict resolution is ask', async () => {
      const serverEvent: CalendarEvent = {
        id: 'evt-new',
        calendarId: 'cal-1',
        title: 'New Event',
        start: '2025-06-10T10:00:00',
        end: '2025-06-10T11:00:00',
        isAllDay: false,
        sequence: 0,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      expect(store.events.find((e) => e.id === 'evt-new')).toBeDefined()
    })

    it('does not create conflict when sequences are equal (no real conflict)', async () => {
      const localEvent: CalendarEvent = {
        id: 'evt-same',
        calendarId: 'cal-1',
        title: 'Same Version',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 2,
      }
      act(() => {
        useCalendarStore.getState().addEvent(localEvent)
      })

      const serverEvent: CalendarEvent = {
        id: 'evt-same',
        calendarId: 'cal-1',
        title: 'Updated from Server',
        start: '2025-06-01T10:00:00',
        end: '2025-06-01T11:00:00',
        isAllDay: false,
        sequence: 2,
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // No conflict — same sequence means safe to update
      expect(result.current.syncState.conflicts).toHaveLength(0)

      // Event should be updated
      const store = useCalendarStore.getState()
      const evt = store.events.find((e) => e.id === 'evt-same')
      expect(evt?.title).toBe('Updated from Server')
    })
  })

  // -----------------------------------------------------------------------
  // Bug 23: Concurrent processPendingChanges
  // -----------------------------------------------------------------------
  describe('Bug 23: concurrent processPendingChanges prevention', () => {
    it('does not run processPendingChanges concurrently', async () => {
      vi.useFakeTimers()

      let resolveFirst: () => void
      const firstCall = new Promise<void>((resolve) => {
        resolveFirst = resolve
      })

      // Make pushEvent block until we resolve it
      mockSyncEngineInstance.pushEvent.mockImplementation(() => firstCall)

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-1',
          type: 'create',
          eventId: 'evt-1',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      // Wait for mount effect to start processing
      await vi.advanceTimersByTimeAsync(100)

      // The first call should be in progress
      expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledTimes(1)

      // Fire the interval while first call is still running
      await vi.advanceTimersByTimeAsync(30000)

      // Should NOT have started a second call
      expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledTimes(1)

      // Resolve the first call
      resolveFirst!()
      await vi.advanceTimersByTimeAsync(100)

      vi.useRealTimers()
    })

    it('allows next call after previous completes', async () => {
      vi.useFakeTimers()

      mockSyncEngineInstance.pushEvent.mockResolvedValue({ url: 'https://...', etag: 'abc' })

      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockAccountStorage.getPendingChanges.mockReturnValue([
        {
          id: 'pc-2',
          type: 'create',
          eventId: 'evt-2',
          calendarId: 'cal-1',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ] as any)

      renderHook(() => useCalDAV())

      // Mount processes pending changes
      await vi.advanceTimersByTimeAsync(100)

      const firstCount = mockSyncEngineInstance.pushEvent.mock.calls.length
      expect(firstCount).toBeGreaterThanOrEqual(1)

      // After first call completes, the next interval should be able to run
      await vi.advanceTimersByTimeAsync(30000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBeGreaterThan(firstCount)

      vi.useRealTimers()
    })
  })

  // -----------------------------------------------------------------------
  // Bug 29: Sequence increments unconditionally
  // -----------------------------------------------------------------------
  describe('Bug 29: sequence only increments when data changed', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
    })

    it('does not increment sequence when event data is identical', async () => {
      // Add an existing event to the store with the same data
      const existingEvent: CalendarEvent = {
        ...mockEvent,
        sequence: 5,
        etag: 'old-etag',
      }
      act(() => {
        useCalendarStore.getState().addEvent(existingEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      // Update with identical data (same sequence)
      const sameEvent: CalendarEvent = {
        ...mockEvent,
        sequence: 5,
        etag: 'old-etag',
      }

      await act(async () => {
        await result.current.updateEvent('cal-1', sameEvent)
      })

      // Sequence should NOT have been incremented
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 5 }),
        'old-etag'
      )
    })

    it('increments sequence when event title changes', async () => {
      const existingEvent: CalendarEvent = {
        ...mockEvent,
        sequence: 3,
        etag: 'etag-3',
      }
      act(() => {
        useCalendarStore.getState().addEvent(existingEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      const updatedEvent: CalendarEvent = {
        ...mockEvent,
        title: 'Updated Title',
        sequence: 3,
        etag: 'etag-3',
      }

      await act(async () => {
        await result.current.updateEvent('cal-1', updatedEvent)
      })

      // Sequence should have been incremented
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 4 }),
        'etag-3'
      )
    })

    it('increments sequence when event start time changes', async () => {
      const existingEvent: CalendarEvent = {
        ...mockEvent,
        sequence: 0,
        etag: 'etag-0',
      }
      act(() => {
        useCalendarStore.getState().addEvent(existingEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      const updatedEvent: CalendarEvent = {
        ...mockEvent,
        start: '2025-06-01T12:00:00',
        end: '2025-06-01T13:00:00',
        sequence: 0,
        etag: 'etag-0',
      }

      await act(async () => {
        await result.current.updateEvent('cal-1', updatedEvent)
      })

      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 1 }),
        'etag-0'
      )
    })

    it('increments sequence when categories change', async () => {
      const existingEvent: CalendarEvent = {
        ...mockEvent,
        categories: ['work'],
        sequence: 2,
        etag: 'etag-2',
      }
      act(() => {
        useCalendarStore.getState().addEvent(existingEvent)
      })

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      const updatedEvent: CalendarEvent = {
        ...mockEvent,
        categories: ['work', 'important'],
        sequence: 2,
        etag: 'etag-2',
      }

      await act(async () => {
        await result.current.updateEvent('cal-1', updatedEvent)
      })

      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 3 }),
        'etag-2'
      )
    })

    it('increments sequence when event has no existing store entry', async () => {
      // No event in the store (new event being synced)
      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      const newEvent: CalendarEvent = {
        ...mockEvent,
        sequence: 0,
        etag: 'new-etag',
      }

      await act(async () => {
        await result.current.updateEvent('cal-1', newEvent)
      })

      // Should increment since no existing event means it's new
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ sequence: 1 }),
        'new-etag'
      )
    })
  })

  // -----------------------------------------------------------------------
  // Bug 31: Category UUID filtering
  // -----------------------------------------------------------------------
  describe('Bug 31: categories are not filtered by UUID pattern', () => {
    beforeEach(() => {
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([mockCalendar])
    })

    it('does not filter categories that look like UUIDs during sync', async () => {
      const serverEvent: CalendarEvent = {
        id: 'evt-uuid-cats',
        calendarId: 'cal-1',
        title: 'UUID Category Event',
        start: '2025-06-10T10:00:00',
        end: '2025-06-10T11:00:00',
        isAllDay: false,
        sequence: 0,
        categories: ['550e8400-e29b-41d4-a716-446655440000', 'normal-category'],
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      const uuidMod = await import('@/lib/uuid')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])
      vi.mocked(uuidMod.isUUID).mockReturnValue(true)

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      // The event should have BOTH categories, not filtered
      const store = useCalendarStore.getState()
      const evt = store.events.find((e) => e.id === 'evt-uuid-cats')
      expect(evt).toBeDefined()
      expect(evt?.categories).toContain('550e8400-e29b-41d4-a716-446655440000')
      expect(evt?.categories).toContain('normal-category')
    })

    it('does not filter UUID-looking categories during addAccount', async () => {
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      const uuidMod = await import('@/lib/uuid')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([])
      vi.mocked(uuidMod.isUUID).mockReturnValue(true)

      // Mock saveAccount to return an object with an id
      mockAccountStorage.saveAccount.mockReturnValue({
        id: 'new-acc',
        name: 'Test Account',
        serverUrl: 'https://caldav.example.com',
        proxyUrl: null,
        username: 'user',
        credentialId: 'cred-1',
      })
      // Set up initial accounts so hook mount finds them
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([{ ...mockCalendar, id: 'existing-cal' }])

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([
          {
            url: 'https://...',
            data: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:test\r\nSUMMARY:Test\r\nDTSTART:20250615T100000Z\r\nDTEND:20250615T110000Z\r\nCATEGORIES:550e8400-e29b-41d4-a716-446655440000,my-tag\r\nEND:VEVENT\r\nEND:VCALENDAR',
            etag: 'etag1',
          },
        ]),
        fetchCalendars: vi.fn().mockResolvedValue([
          {
            id: 'cal-1',
            url: 'https://caldav.example.com/cal/',
            name: 'Test',
            color: '#4285F4',
            isVisible: true,
            isDefault: true,
          },
        ]),
      } as any)

      // The parsed event should include UUID categories
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([
        {
          id: 'evt-cats',
          calendarId: 'cal-1',
          title: 'Test',
          start: '2025-06-15T10:00:00',
          end: '2025-06-15T11:00:00',
          isAllDay: false,
          categories: ['550e8400-e29b-41d4-a716-446655440000', 'my-tag'],
        },
      ])

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBeGreaterThanOrEqual(1))

      await act(async () => {
        await result.current.addAccount(
          'https://caldav.example.com',
          'user',
          'pass',
          'Test Account'
        )
      })

      // UUID category should have been auto-created, not filtered
      const store = useCalendarStore.getState()
      const uuidCat = store.categories.find(
        (c) => c.name === '550e8400-e29b-41d4-a716-446655440000'
      )
      expect(uuidCat).toBeDefined()

      const normalCat = store.categories.find((c) => c.name === 'my-tag')
      expect(normalCat).toBeDefined()
    })

    it('still auto-creates non-UUID categories from server', async () => {
      const serverEvent: CalendarEvent = {
        id: 'evt-normal-cats',
        calendarId: 'cal-1',
        title: 'Normal Category Event',
        start: '2025-06-10T10:00:00',
        end: '2025-06-10T11:00:00',
        isAllDay: false,
        sequence: 0,
        categories: ['work', 'important'],
      }

      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      const uuidMod = await import('@/lib/uuid')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([serverEvent])
      vi.mocked(uuidMod.isUUID).mockReturnValue(false)

      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi
          .fn()
          .mockResolvedValue([{ url: 'https://...', data: 'ical-data', etag: 'etag1' }]),
        fetchCalendars: vi.fn().mockResolvedValue([mockCalendar]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await result.current.syncAccount('acc-1')
      })

      const store = useCalendarStore.getState()
      expect(store.categories.find((c) => c.name === 'work')).toBeDefined()
      expect(store.categories.find((c) => c.name === 'important')).toBeDefined()
    })
  })

  // -----------------------------------------------------------------------
  // Phase 3 — queued edits are never lost (offline guard, status-aware
  // classification, backoff, stale-etag 412 recovery, resilient sync loops)
  // -----------------------------------------------------------------------
  describe('Phase 3: pending-change resilience', () => {
    const queuedCreate = {
      id: 'pc-p3',
      type: 'create' as const,
      eventId: 'evt-p3',
      calendarId: 'cal-1',
      data: JSON.stringify(mockEvent),
      timestamp: '2025-01-01T00:00:00Z',
      retryCount: 0,
    }

    function queueWith(change: unknown): void {
      mockAccountStorage.getPendingChanges.mockReturnValue([change] as any)
    }

    it('waits through ten locked-credential ticks and replays after unlock', async () => {
      queueWith(queuedCreate)
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockCredentials.getCredentialById.mockResolvedValue(undefined)
      renderHook(() => useCalDAV())
      const online = async () => {
        await act(async () => {
          window.dispatchEvent(new Event('online'))
        })
      }
      for (let i = 0; i < 10; i++) await online()
      expect(mockCredentials.getCredentialById.mock.calls.length).toBeGreaterThanOrEqual(10)
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
      expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      mockCredentials.getCredentialById.mockResolvedValue({
        username: 'fixture',
        password: 'fixture',
      })
      await online()
      expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledTimes(1)
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith(queuedCreate.id)
    })

    it('does not acknowledge a replacement edit made while PUT is in flight', async () => {
      const event = { ...mockEvent, etag: '"base"', syncStatus: 'failed' as const }
      useCalendarStore.getState().addEvent(event)
      const update = {
        ...queuedCreate,
        eventId: event.id,
        type: 'update',
        data: JSON.stringify(event),
      }
      queueWith(update)
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      let complete!: () => void
      mockSyncEngineInstance.updateEvent.mockReturnValueOnce(
        new Promise((resolve) => {
          complete = () => resolve({ url: mockCalendar.url + 'event.ics', etag: '"first"' })
        })
      )
      renderHook(() => useCalDAV())
      await waitFor(() => expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalled())
      await act(async () => {
        useCalendarStore.getState().updateEvent(event.id, { title: 'second', syncStatus: 'failed' })
        queueWith({
          ...update,
          id: 'replacement',
          data: JSON.stringify({ ...event, title: 'second' }),
        })
        complete()
      })
      expect(accountStorage.rebasePendingWrite).toHaveBeenCalledWith(
        update,
        mockCalendar.url + 'event.ics',
        '"first"'
      )
      expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      expect(useCalendarStore.getState().events.find((e) => e.id === event.id)).toMatchObject({
        title: 'second',
        syncStatus: 'failed',
      })
    })

    it.each(['', 'W/"old"'])(
      'checks the remote body before replay with validator %j',
      async (etag) => {
        useSettingsStore.getState().updateSettings({ conflictResolution: 'server-wins' })
        queueWith({
          ...queuedCreate,
          eventId: mockEvent.id,
          type: 'update',
          data: JSON.stringify({ ...mockEvent, etag, resourceHref: mockCalendar.url + 'edit.ics' }),
        })
        mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
        mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
        vi.mocked(rawIcs.getRawIcs).mockResolvedValue({ etag, ics: 'original' })
        const readCalendarObject = vi.fn().mockResolvedValue({ etag: '"new"', data: 'other edit' })
        mockCalDAVClient.createCalDAVClient.mockResolvedValue({ readCalendarObject } as any)
        renderHook(() => useCalDAV())
        await waitFor(() =>
          expect(mockAccountStorage.setPendingConflict).toHaveBeenCalledWith(queuedCreate.id, true)
        )
        expect(readCalendarObject).toHaveBeenCalled()
        expect(mockSyncEngineInstance.updateEvent).not.toHaveBeenCalled()
        expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      }
    )

    it.each(['server-wins', 'ask'] as const)(
      'protects a changed recurrence resource under %s',
      async (policy) => {
        useSettingsStore.getState().updateSettings({ conflictResolution: policy })
        const master = {
          ...mockEvent,
          uid: 'shared',
          etag: '"old"',
          resourceHref: mockCalendar.url + 'group.ics',
        }
        const exception = {
          ...master,
          id: 'override',
          recurrenceMasterId: master.id,
          recurrenceId: master.start,
        }
        useCalendarStore.getState().addEvent(master)
        useCalendarStore.getState().addEvent(exception)
        queueWith({
          ...queuedCreate,
          eventId: exception.id,
          type: 'update',
          data: JSON.stringify(exception),
        })
        mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
        mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
        mockSyncEngineInstance.updateEventGroup.mockRejectedValueOnce({ status: 412 })
        vi.mocked(rawIcs.getRawIcs).mockResolvedValue({ etag: '"old"', ics: 'original' })
        mockCalDAVClient.createCalDAVClient.mockResolvedValue({
          readCalendarObject: vi
            .fn()
            .mockResolvedValue({ etag: '"new"', data: 'changed exception' }),
        } as any)
        const { result } = renderHook(() => useCalDAV())
        await waitFor(() =>
          expect(mockAccountStorage.setPendingConflict).toHaveBeenCalledWith(queuedCreate.id, true)
        )
        expect(mockSyncEngineInstance.updateEventGroup).toHaveBeenCalledTimes(1)
        expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
        expect(result.current.syncState.conflicts).toHaveLength(policy === 'ask' ? 1 : 0)
      }
    )

    it('does not attempt queued writes while the browser is offline', async () => {
      const original = navigator.onLine
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      try {
        queueWith(queuedCreate)
        mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
        mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])

        renderHook(() => useCalDAV())

        // Give the mount cycle time to run — the guard must return before
        // any engine call.
        await new Promise((resolve) => setTimeout(resolve, 50))

        expect(mockSyncEngineInstance.pushEvent).not.toHaveBeenCalled()
        expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
        expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      } finally {
        Object.defineProperty(navigator, 'onLine', { configurable: true, value: original })
      }
    })

    it('does not count a network failure toward MAX_RETRIES', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(
        new Error('No network connection. Please check your internet connection.')
      )
      queueWith(queuedCreate)
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalled()
      })
      // The change stays queued, uncounted and undropped.
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
      expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
    })

    // The store is empty here, so this also pins the #163 fallback: with no
    // live copy of the event the queued snapshot's etag is what goes out.
    it('recovers from a stale-etag 412 by re-fetching the etag and re-applying once', async () => {
      const updateEvent = {
        ...mockEvent,
        id: 'evt-412',
        etag: '"stale"',
        resourceHref: 'https://caldav.example.com/cal/main/evt-412.ics',
      }
      queueWith({
        id: 'pc-412',
        type: 'update',
        eventId: 'evt-412',
        calendarId: 'cal-1',
        data: JSON.stringify(updateEvent),
        timestamp: '2025-01-01T00:00:00Z',
        retryCount: 0,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockSyncEngineInstance.updateEvent
        .mockRejectedValueOnce(
          Object.assign(
            new Error(
              'PUT https://caldav.example.com/cal/main/evt-412.ics failed: HTTP 412: If-Match precondition failed'
            ),
            { status: 412 }
          )
        )
        .mockResolvedValueOnce({
          url: 'https://caldav.example.com/cal/main/evt-412.ics',
          etag: '"fresh"',
        })
      vi.mocked(rawIcs.getRawIcs).mockResolvedValue({ etag: '"stale"', ics: 'original' })
      const readCalendarObject = vi.fn().mockResolvedValue({ etag: '"fresh"', data: 'original' })
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([]),
        readCalendarObject,
      } as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-412')
      })

      // The stale etag went out first, the re-fetched one second — never a
      // replay of the dead etag.
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledTimes(2)
      expect(mockSyncEngineInstance.updateEvent.mock.calls[0][1]).toBe('"stale"')
      expect(mockSyncEngineInstance.updateEvent.mock.calls[1][1]).toBe('"fresh"')
      expect(readCalendarObject).toHaveBeenCalledWith(
        mockCalendar.url,
        'https://caldav.example.com/cal/main/evt-412.ics'
      )
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
    })

    it('never substitutes a newer live etag for the queued base', async () => {
      const href = 'https://caldav.example.com/cal/main/evt-163.ics'
      useCalendarStore.getState().addEvent({
        ...mockEvent,
        id: 'evt-163',
        etag: '"current"',
        resourceHref: href,
      })
      queueWith({
        id: 'pc-163',
        type: 'update',
        eventId: 'evt-163',
        calendarId: 'cal-1',
        // The snapshot still carries the dead etag from the failed direct write.
        data: JSON.stringify({
          ...mockEvent,
          id: 'evt-163',
          etag: '"dead"',
          resourceHref: href,
        }),
        timestamp: '2025-01-01T00:00:00Z',
        retryCount: 0,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      const fetchEtag = vi.fn().mockResolvedValue('"current"')
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([]),
        fetchEtag,
      } as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-163')
      })

      // One PUT, against the queued etag. No 412, so no recovery PROPFIND.
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledTimes(1)
      expect(mockSyncEngineInstance.updateEvent.mock.calls[0][1]).toBe('"dead"')
      expect(fetchEtag).not.toHaveBeenCalled()
    })

    it('writes the etag recovery re-fetched back to the live store', async () => {
      useSettingsStore.getState().updateSettings({ conflictResolution: 'local-wins' })
      const href = 'https://caldav.example.com/cal/main/evt-163b.ics'
      // Store and snapshot agree on a dead etag — nothing refreshed either
      // between the failed direct write and this replay, so recovery runs.
      useCalendarStore.getState().addEvent({
        ...mockEvent,
        id: 'evt-163b',
        etag: '"dead"',
        resourceHref: href,
      })
      queueWith({
        id: 'pc-163b',
        type: 'update',
        eventId: 'evt-163b',
        calendarId: 'cal-1',
        data: JSON.stringify({
          ...mockEvent,
          id: 'evt-163b',
          etag: '"dead"',
          resourceHref: href,
        }),
        timestamp: '2025-01-01T00:00:00Z',
        retryCount: 0,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockSyncEngineInstance.updateEvent
        .mockRejectedValueOnce(
          Object.assign(new Error(`PUT ${href} failed: HTTP 412: If-Match precondition failed`), {
            status: 412,
          })
        )
        .mockResolvedValueOnce({ url: href, etag: '"after-put"' })
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([]),
        readCalendarObject: vi.fn().mockResolvedValue({ etag: '"propfind"', data: 'changed' }),
      } as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-163b')
      })

      expect(mockSyncEngineInstance.updateEvent.mock.calls[1][1]).toBe('"propfind"')
      // The etag the successful PUT returned lands in the store, so the next
      // write starts from a live etag instead of repeating this recovery.
      const stored = useCalendarStore.getState().events.find((e) => e.id === 'evt-163b')
      expect(stored?.etag).toBe('"after-put"')
      expect(stored?.syncStatus).toBe('synced')
    })

    it('pauses an update that still 412s after a fresh etag, keeping the local edit', async () => {
      vi.mocked(rawIcs.getRawIcs).mockResolvedValue({ etag: '"stale"', ics: 'original' })
      const updateEvent = {
        ...mockEvent,
        id: 'evt-412b',
        etag: '"stale"',
        resourceHref: 'https://caldav.example.com/cal/main/evt-412b.ics',
      }
      queueWith({
        id: 'pc-412b',
        type: 'update',
        eventId: 'evt-412b',
        calendarId: 'cal-1',
        data: JSON.stringify(updateEvent),
        timestamp: '2025-01-01T00:00:00Z',
        retryCount: 0,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockSyncEngineInstance.updateEvent.mockRejectedValue(
        Object.assign(
          new Error(
            'PUT https://caldav.example.com/cal/main/evt-412b.ics failed: HTTP 412: If-Match precondition failed'
          ),
          { status: 412 }
        )
      )
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([]),
        readCalendarObject: vi.fn().mockResolvedValue({ etag: '"fresh"', data: 'original' }),
      } as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.setPendingConflict).toHaveBeenCalledWith('pc-412b', true)
        expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      })
      // One stale attempt + one fresh attempt, then it is paused — no loop.
      expect(mockSyncEngineInstance.updateEvent).toHaveBeenCalledTimes(2)
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('changed on the server'))
    })

    it('drops a create that fails with 507 (quota) and explains why', async () => {
      mockSyncEngineInstance.pushEvent.mockRejectedValue(
        Object.assign(new Error('PUT https://... failed: HTTP 507: Insufficient Storage'), {
          status: 507,
        })
      )
      queueWith(queuedCreate)
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-p3')
      })
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('storage is full'))
    })

    it('waits out the exponential backoff window before retrying a counted failure', async () => {
      vi.useFakeTimers()
      const queue = [queuedCreate]
      mockAccountStorage.getPendingChanges.mockReturnValue(queue as any)
      mockAccountStorage.updatePendingChangeRetry.mockImplementation((id: string) => {
        const entry = queue.find((c) => c.id === id)
        if (entry) entry.retryCount += 1
      })
      mockAccountStorage.removePendingChange.mockImplementation((id: string) => {
        const idx = queue.findIndex((c) => c.id === id)
        if (idx !== -1) queue.splice(idx, 1)
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      mockSyncEngineInstance.pushEvent.mockRejectedValue(
        Object.assign(new Error('PUT https://... failed: HTTP 500'), { status: 500 })
      )

      renderHook(() => useCalDAV())

      // Mount attempt fails (counted) → retryCount 1.
      await vi.advanceTimersByTimeAsync(100)
      expect(queue[0].retryCount).toBe(1)
      const callsAfterFirst = mockSyncEngineInstance.pushEvent.mock.calls.length

      // 30s later: backoff(1) = 60s not elapsed → skipped, nothing attempted.
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBe(callsAfterFirst)
      expect(queue[0].retryCount).toBe(1)

      // 60s total: the window has elapsed → attempted again (and counted again).
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBeGreaterThan(callsAfterFirst)
      expect(queue[0].retryCount).toBe(2)

      vi.useRealTimers()
    })

    it('drops an exhausted update with a toast naming the event', async () => {
      queueWith({
        ...queuedCreate,
        id: 'pc-exh-toast',
        type: 'update',
        eventId: 'evt-exh-toast',
        retryCount: 10,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-exh-toast')
      })
      expect(mockSyncEngineInstance.updateEvent).not.toHaveBeenCalled()
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Test Event'))
    })

    it('syncs the remaining calendars when one collection throws', async () => {
      const calA = { ...mockCalendar, id: 'cal-a', url: 'https://caldav.example.com/cal/a/' }
      const calB = { ...mockCalendar, id: 'cal-b', url: 'https://caldav.example.com/cal/b/' }
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([calA, calB])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([calA, calB])

      const eventB = { ...mockEvent, id: 'evt-b', calendarId: 'cal-b' }
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([eventB])
      const fetchEvents = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('REPORT https://caldav.example.com/cal/a/ failed: HTTP 500'), {
            status: 500,
          })
        )
        .mockResolvedValue([
          { url: 'https://caldav.example.com/cal/b/evt-b.ics', data: 'ical-data', etag: 'etag1' },
        ])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents,
        fetchCalendars: vi.fn().mockResolvedValue([calA, calB]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(1))

      await act(async () => {
        await expect(result.current.syncAccount('acc-1')).rejects.toThrow(
          /Sync finished with errors/
        )
      })

      // Calendar B's events still landed despite A failing.
      expect(useCalendarStore.getState().events.find((e) => e.id === 'evt-b')).toBeDefined()
    })

    it('drains the pending queue from the finally even when a calendar sync fails', async () => {
      const queue = [
        {
          id: 'pc-fin',
          type: 'create' as const,
          eventId: 'evt-fin',
          calendarId: 'cal-a',
          data: JSON.stringify(mockEvent),
          timestamp: '2025-01-01T00:00:00Z',
          retryCount: 0,
        },
      ]
      mockAccountStorage.getPendingChanges.mockReturnValue(queue as any)
      mockAccountStorage.removePendingChange.mockImplementation((id: string) => {
        const idx = queue.findIndex((c) => c.id === id)
        if (idx !== -1) queue.splice(idx, 1)
      })
      mockAccountStorage.updatePendingChangeRetry.mockImplementation((id: string) => {
        const entry = queue.find((c) => c.id === id)
        if (entry) entry.retryCount += 1
      })

      const calA = { ...mockCalendar, id: 'cal-a', url: 'https://caldav.example.com/cal/a/' }
      const calB = { ...mockCalendar, id: 'cal-b', url: 'https://caldav.example.com/cal/b/' }
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([calA, calB])
      mockAccountStorage.getAccountById.mockReturnValue(mockAccount)
      mockAccountStorage.getCalendarsByAccountId.mockReturnValue([calA, calB])

      // The mount attempt fails with a TRANSIENT error (uncounted, no
      // backoff entry), so the sync's finally is free to attempt again
      // immediately.
      mockSyncEngineInstance.pushEvent
        .mockRejectedValueOnce(
          new Error('No network connection. Please check your internet connection.')
        )
        .mockResolvedValue({ url: 'https://...', etag: 'abc' })

      const eventB = { ...mockEvent, id: 'evt-b', calendarId: 'cal-b' }
      const iCalendarAdapter = await import('../../adapter/iCalendarAdapter')
      vi.mocked(iCalendarAdapter.parseICALData).mockReturnValue([eventB])
      const fetchEvents = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('REPORT https://caldav.example.com/cal/a/ failed: HTTP 500'), {
            status: 500,
          })
        )
        .mockResolvedValue([
          { url: 'https://caldav.example.com/cal/b/evt-b.ics', data: 'ical-data', etag: 'etag1' },
        ])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents,
        fetchCalendars: vi.fn().mockResolvedValue([calA, calB]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(mockSyncEngineInstance.pushEvent).toHaveBeenCalledTimes(1))

      await act(async () => {
        await expect(result.current.syncAccount('acc-1')).rejects.toThrow(
          /Sync finished with errors/
        )
      })

      // The finally drained the queue: the queued create landed and was removed.
      expect(queue).toHaveLength(0)
      expect(mockAccountStorage.removePendingChange).toHaveBeenCalledWith('pc-fin')
    })

    it('syncAll keeps going after one account fails', async () => {
      const acc2 = { ...mockAccount, id: 'acc-2', credentialId: 'cred-2' }
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount, acc2])
      mockAccountStorage.getAccountById.mockImplementation((id: string) =>
        id === 'acc-2' ? acc2 : mockAccount
      )
      mockCredentials.getCredentialById.mockImplementation((id: string) =>
        id === 'cred-2' ? undefined : { id: 'cred-1', serverUrl: '', username: '', password: '' }
      )
      mockAccountStorage.getCalendarsByAccountId.mockImplementation((id: string) =>
        id === 'acc-1' ? [mockCalendar] : []
      )
      const fetchEvents = vi.fn().mockResolvedValue([])
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents,
        fetchCalendars: vi.fn().mockResolvedValue([]),
      } as any)

      const { result } = renderHook(() => useCalDAV())
      await waitFor(() => expect(result.current.accounts.length).toBe(2))

      await act(async () => {
        await expect(result.current.syncAll()).rejects.toThrow(/Sync finished with errors/)
      })

      // Account 1 was still synced even though account 2 failed.
      expect(fetchEvents).toHaveBeenCalled()
    })

    it('pauses a delete that still 412s after a fresh etag, keeping the local event', async () => {
      vi.mocked(rawIcs.getRawIcs).mockResolvedValue({ etag: '"stale"', ics: 'original' })
      const deleteEvent = {
        ...mockEvent,
        id: 'evt-del-412',
        etag: '"stale"',
        resourceHref: 'https://caldav.example.com/cal/main/evt-del-412.ics',
      }
      queueWith({
        id: 'pc-del-412',
        type: 'delete',
        eventId: 'evt-del-412',
        calendarId: 'cal-1',
        data: JSON.stringify(deleteEvent),
        timestamp: '2025-01-01T00:00:00Z',
        retryCount: 0,
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      // The event exists locally — a conflicted delete must NOT erase it.
      act(() => {
        useCalendarStore.getState().addEvent(deleteEvent)
      })
      // Every attempt 412s: stale first, then still stale against the fresh etag.
      mockSyncEngineInstance.deleteEvent.mockRejectedValue(
        Object.assign(
          new Error(
            'DELETE https://caldav.example.com/cal/main/evt-del-412.ics failed: HTTP 412: If-Match precondition failed'
          ),
          { status: 412 }
        )
      )
      mockCalDAVClient.createCalDAVClient.mockResolvedValue({
        fetchEvents: vi.fn().mockResolvedValue([]),
        fetchCalendars: vi.fn().mockResolvedValue([]),
        readCalendarObject: vi.fn().mockResolvedValue({ etag: '"fresh"', data: 'original' }),
      } as any)

      renderHook(() => useCalDAV())

      await waitFor(() => {
        expect(mockAccountStorage.setPendingConflict).toHaveBeenCalledWith('pc-del-412', true)
        expect(mockAccountStorage.removePendingChange).not.toHaveBeenCalled()
      })

      // Stale attempt + fresh attempt, then paused — no loop, no retry count.
      expect(mockSyncEngineInstance.deleteEvent).toHaveBeenCalledTimes(2)
      expect(mockSyncEngineInstance.deleteEvent.mock.calls[0][1]).toBe('"stale"')
      expect(mockSyncEngineInstance.deleteEvent.mock.calls[1][1]).toBe('"fresh"')
      expect(mockAccountStorage.updatePendingChangeRetry).not.toHaveBeenCalled()
      // A delete-flavored conflict toast, mirroring the update path's wording.
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining("Couldn't delete"))
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('changed on the server'))
      // The local event survives: storeDeleteEvent only runs on a successful delete.
      expect(useCalendarStore.getState().events.find((e) => e.id === 'evt-del-412')).toBeDefined()
    })

    it('honors a server Retry-After when gating a 429-counted retry', async () => {
      vi.useFakeTimers()
      // Do NOT spread the describe-level queuedCreate: the earlier
      // exponential-backoff test mutates that shared fixture's retryCount to 2,
      // so a fresh change with an explicit retryCount is required here.
      const queue = [
        {
          ...queuedCreate,
          id: 'pc-429',
          retryCount: 0,
        },
      ]
      mockAccountStorage.getPendingChanges.mockReturnValue(queue as any)
      mockAccountStorage.updatePendingChangeRetry.mockImplementation((id: string) => {
        const entry = queue.find((c) => c.id === id)
        if (entry) entry.retryCount += 1
      })
      mockAccountStorage.removePendingChange.mockImplementation((id: string) => {
        const idx = queue.findIndex((c) => c.id === id)
        if (idx !== -1) queue.splice(idx, 1)
      })
      mockAccountStorage.getAllAccounts.mockReturnValue([mockAccount])
      mockAccountStorage.getAllCalendars.mockReturnValue([mockCalendar])
      // 429 with the server's own Retry-After of 120s.
      mockSyncEngineInstance.pushEvent.mockRejectedValue(
        Object.assign(new Error('PUT https://... failed: HTTP 429: Too Many Requests'), {
          status: 429,
          retryAfter: 120,
        })
      )

      renderHook(() => useCalDAV())

      // Mount attempt fails (counted) → retryCount 1, Retry-After remembered.
      await vi.advanceTimersByTimeAsync(100)
      expect(queue[0].retryCount).toBe(1)
      const callsAfterFirst = mockSyncEngineInstance.pushEvent.mock.calls.length

      // 60s in: exponential backoff(1) = 60s has elapsed, but the server asked
      // for 120s — the gate must still hold.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBe(callsAfterFirst)
      expect(queue[0].retryCount).toBe(1)

      // 120s total: the Retry-After bound has elapsed → attempted again.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mockSyncEngineInstance.pushEvent.mock.calls.length).toBeGreaterThan(callsAfterFirst)
      expect(queue[0].retryCount).toBe(2)

      vi.useRealTimers()
    })
  })
})
