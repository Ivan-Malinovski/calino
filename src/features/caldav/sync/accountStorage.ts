import type { CalDAVAccount, CalDAVCalendar, PendingChange } from '../types'
import { createUuid } from '@/lib/uuid'

const ACCOUNTS_KEY = 'calino_caldav_accounts'
const PENDING_CHANGES_KEY = 'calino_pending_changes'

/**
 * The queue lives in localStorage, which nothing can subscribe to, so the
 * mutators announce themselves here. Cached as a count rather than re-parsing
 * on every read: subscribers only ever ask how many are waiting, and
 * `useSyncExternalStore` asks on every render.
 */
const pendingListeners = new Set<() => void>()
let cachedPendingCount: number | null = null
let conflicts: PendingChange[] | undefined

export function getPendingConflicts(): PendingChange[] {
  return (conflicts ??= getPendingChanges().filter((change) => change.conflict))
}

function announcePendingChanged(count: number): void {
  conflicts = undefined
  cachedPendingCount = count
  for (const listener of pendingListeners) listener()
}

/** Subscribe to the size of the retry queue. Returns an unsubscribe. */
export function subscribeToPendingChanges(listener: () => void): () => void {
  pendingListeners.add(listener)
  return () => {
    pendingListeners.delete(listener)
  }
}

/** How many writes are queued for retry, without re-parsing storage. */
export function getPendingChangeCount(): number {
  cachedPendingCount ??= getPendingChanges().length
  return cachedPendingCount
}

export function saveAccount(
  account: Omit<CalDAVAccount, 'id' | 'createdAt' | 'lastSyncAt' | 'proxyUrl'> & {
    proxyUrl?: string | null
  }
): CalDAVAccount {
  const accounts = getAllAccounts()
  const newAccount: CalDAVAccount = {
    ...account,
    proxyUrl: account.proxyUrl ?? null,
    id: createUuid(),
    createdAt: new Date().toISOString(),
    lastSyncAt: null,
  }
  accounts.push(newAccount)
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
  return newAccount
}

export function getAllAccounts(): CalDAVAccount[] {
  const stored = localStorage.getItem(ACCOUNTS_KEY)
  if (!stored) {
    return []
  }
  try {
    return JSON.parse(stored) as CalDAVAccount[]
  } catch {
    console.warn(
      '[CalDAV] Failed to parse stored accounts from localStorage. Data may be corrupted.'
    )
    return []
  }
}

export function getAccountById(id: string): CalDAVAccount | undefined {
  const accounts = getAllAccounts()
  return accounts.find((a) => a.id === id)
}

export function updateAccount(id: string, updates: Partial<CalDAVAccount>): void {
  const accounts = getAllAccounts()
  const index = accounts.findIndex((a) => a.id === id)
  if (index !== -1) {
    accounts[index] = { ...accounts[index], ...updates }
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
  }
}

export function deleteAccount(id: string): void {
  const accounts = getAllAccounts()
  const filtered = accounts.filter((a) => a.id !== id)
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(filtered))
}

export function updateAccountLastSync(id: string): void {
  updateAccount(id, { lastSyncAt: new Date().toISOString() })
}

const CALENDARS_KEY = 'calino_caldav_calendars'

export function saveCalendar(calendar: CalDAVCalendar): void {
  const calendars = getAllCalendars()
  const existingIndex = calendars.findIndex((c) => c.id === calendar.id)

  if (existingIndex !== -1) {
    calendars[existingIndex] = calendar
  } else {
    calendars.push(calendar)
  }

  localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars))
}

export function getAllCalendars(): CalDAVCalendar[] {
  const stored = localStorage.getItem(CALENDARS_KEY)
  if (!stored) {
    return []
  }
  try {
    return JSON.parse(stored) as CalDAVCalendar[]
  } catch {
    console.warn(
      '[CalDAV] Failed to parse stored calendars from localStorage. Data may be corrupted.'
    )
    return []
  }
}

export function getCalendarsByAccountId(accountId: string): CalDAVCalendar[] {
  const calendars = getAllCalendars()
  return calendars.filter((c) => c.accountId === accountId)
}

export function updateCalendar(id: string, updates: Partial<CalDAVCalendar>): void {
  const calendars = getAllCalendars()
  const index = calendars.findIndex((c) => c.id === id)
  if (index !== -1) {
    calendars[index] = { ...calendars[index], ...updates }
    localStorage.setItem(CALENDARS_KEY, JSON.stringify(calendars))
  }
}

export function deleteCalendar(id: string): void {
  const calendars = getAllCalendars()
  const filtered = calendars.filter((c) => c.id !== id)
  localStorage.setItem(CALENDARS_KEY, JSON.stringify(filtered))
}

export function deleteCalendarsByAccountId(accountId: string): void {
  const calendars = getAllCalendars()
  const filtered = calendars.filter((c) => c.accountId !== accountId)
  localStorage.setItem(CALENDARS_KEY, JSON.stringify(filtered))
}

// 'create' | 'update' | 'delete' are store-write ops on the same resource;
// consecutive queued writes to one event coalesce into the newest intent.
// 'move' and 'delete-href' are lifecycle ops with different replay semantics
// and different calendarId meanings (move's is the TARGET, delete-href's is
// the SOURCE) and are never coalesced.
const COALESCIBLE_TYPES = new Set(['create', 'update', 'delete'])

export function addPendingChange(
  change: Omit<PendingChange, 'id' | 'timestamp' | 'retryCount'>
): void {
  const changes = getPendingChanges()
  const now = new Date().toISOString()

  const existingIndex = COALESCIBLE_TYPES.has(change.type)
    ? changes.findIndex(
        (c) =>
          COALESCIBLE_TYPES.has(c.type) &&
          c.eventId === change.eventId &&
          c.calendarId === change.calendarId
      )
    : -1

  // Keep the queue position, not the identity: an in-flight acknowledgement
  // or retry for the old payload must never apply to its replacement.
  const entry = { ...change, id: createUuid(), timestamp: now, retryCount: 0 }
  // If creation is still pending, editing it must not turn it into an
  // unconditional overwrite. An in-flight create can rebase it on success.
  if (changes[existingIndex]?.type === 'create' && change.type === 'update') entry.type = 'create'
  if (existingIndex !== -1) changes[existingIndex] = entry
  else changes.push(entry)

  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(changes))
  announcePendingChanged(changes.length)
}

export function getPendingChanges(): PendingChange[] {
  const stored = localStorage.getItem(PENDING_CHANGES_KEY)
  if (!stored) {
    return []
  }
  try {
    return JSON.parse(stored) as PendingChange[]
  } catch {
    console.warn(
      '[CalDAV] Failed to parse stored pending changes from localStorage. Data may be corrupted.'
    )
    return []
  }
}

export function removePendingChange(id: string): void {
  const changes = getPendingChanges()
  const filtered = changes.filter((c) => c.id !== id)
  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(filtered))
  announcePendingChanged(filtered.length)
}

/** Transfer only the acknowledged resource identity, never its older content. */
export function rebasePendingWrite(previous: PendingChange, url: string, etag: string): void {
  const changes = getPendingChanges()
  const next = changes.find(
    (c) =>
      c.id !== previous.id &&
      c.calendarId === previous.calendarId &&
      c.eventId === previous.eventId &&
      COALESCIBLE_TYPES.has(c.type)
  )
  if (!next?.data || !previous.data) return
  const event = JSON.parse(next.data)
  const original = JSON.parse(previous.data)
  if (event.events || event.resourceHref !== original.resourceHref || event.etag !== original.etag)
    return
  if (next.type === 'create') next.type = 'update'
  next.data = JSON.stringify({ ...event, resourceHref: url, etag })
  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(changes))
}

/** Explicit account/calendar removal only, never temporary discovery failures. */
export function discardCalendarChanges(calendarIds: Set<string>): void {
  const changes = getPendingChanges()
  const remaining = changes.filter((change) => {
    if (calendarIds.has(change.calendarId)) return false
    if (change.type !== 'move') return true
    try {
      return !calendarIds.has(JSON.parse(change.data ?? '{}').sourceCalendarId)
    } catch {
      return true
    }
  })
  if (remaining.length === changes.length) return
  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(remaining))
  announcePendingChanged(remaining.length)
}

export function setPendingConflict(id: string, conflict: boolean): void {
  const changes = getPendingChanges()
  const current = changes.find((change) => change.id === id)
  if (!current) return
  current.conflict = conflict
  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(changes))
  announcePendingChanged(changes.length)
}

export function updatePendingChangeRetry(id: string): void {
  const changes = getPendingChanges()
  const index = changes.findIndex((c) => c.id === id)
  if (index !== -1) {
    changes[index].retryCount += 1
    localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify(changes))
  }
}

export function clearPendingChanges(): void {
  localStorage.setItem(PENDING_CHANGES_KEY, JSON.stringify([]))
  announcePendingChanged(0)
}
