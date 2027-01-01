import { suspendPush } from '@/features/desktop/push/control'
import { IncompleteCalendarDiscovery } from '../client/calendarHomes'
import { hasSyncAccess } from './syncAccess'
import { inFlightSyncs, replay, type AccountRun } from './syncActivity'
import { useProvisioning } from '@/hooks/useProvisioning'
import {
  contactSyncs,
  selectedCollections,
  type CollectionSelection,
} from '../sync/collectionSelection'
import { useContactStore } from '@/store/contactStore'
import { isWriter, trackTabWork, beginTabWork } from '@/lib/tabSession'
import { useTabWriter } from '@/hooks/useTabWriter'
import { useRef, useState, useCallback, useContext, useEffect, useMemo } from 'react'
import { Capacitor } from '@capacitor/core'
import { addDays } from 'date-fns'
import type { RollingWritePlan } from '@/types'
import type { CalendarEvent } from '@/types'
import {
  showToast,
  showBrokenEventsNotification,
  showDuplicateUidNotification,
  showUnreadableResourcesNotification,
} from '@/lib/toast'
import { hrefKey } from '@/lib/hrefKey'
import { isCacheSaved } from '@/lib/cacheStorage'
import i18n from '@/lib/i18n'
import type {
  CalDAVAccount,
  CalDAVCalendar,
  CalendarProtocol,
  SyncState,
  ConflictInfo,
  CreateCalendarOptions,
  UpdateCalendarOptions,
  MovePendingData,
  DeleteHrefPendingData,
  PendingChange,
  ServerSubscription,
} from '../types'
import { davUrlKey, isStrongEtag, unwrapFetchEvents } from '../client/CalDAVClient'
import { DEFAULT_CALENDAR_COLOR } from '@/config'
import { createCalendarBackend } from '../client/createBackend'
import {
  clearRejection,
  hasRejections,
  isRejected,
  rejectionCount,
  signInKey,
} from '../client/authRejections'
import type { CalendarBackend } from '../client/CalendarBackend'
import {
  reconcileServerSubscriptions,
  removeServerSubscriptions,
} from '@/features/webcal/serverSubscriptions'
import type { SyncCollectionChange } from '../client/CalDAVClient'
import {
  probeConnection,
  expandProviderUrl,
  type ProbeResult,
  type ConnectionOptions,
} from '../client/discovery'
import { CalDAVConnectionError } from '../client/errors'
import { resolveProvisioningProxy } from '../client/provisioning'
import { isHeadless } from '@/lib/headlessBridge'
import {
  credentialRevision,
  saveCredentials,
  getCredentialById,
  deleteCredential,
  updateCredential,
} from '../client/credentials'
import { parseICALDataAsyncWithStatus } from '../adapter/iCalendarAdapter'
import { keepStoredOverrideId } from '../sync/keepStoredOverrideId'
import { detectUidCollisions, type ParsedWithHref } from '../sync/detectUidCollisions'
import { putAttachments } from '@/lib/attachmentStore'
import { getRawIcs, putRawIcs, deleteRawIcs } from '@/lib/rawIcsStore'
import { mapWithConcurrency, CALDAV_FETCH_CONCURRENCY } from '@/lib/mapWithConcurrency'
import * as storage from '../sync/accountStorage'
import {
  classifyPendingChangeError,
  backoffDelayMs,
  pendingChangeDropMessage,
} from '../sync/pendingChangePolicy'
import { SyncEngine, eventResourceFilename, resourceIsInCollection } from '../sync/syncEngine'
import { moveEventGroup, MoveLostSourceError } from '../sync/moveEvent'
import type { MoveResult } from '../sync/moveEvent'
import { pendingGuardedEventIds } from '../sync/pendingChanges'
import { protectedDraftIds } from '../sync/localDrafts'
import { CalDAVContext } from './calDAVContext'
import { useCalendarStore } from '@/store/calendarStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { useProgressStore, withProgress, isProgressOwned } from '@/store/progressStore'
import { useConfigStore } from '@/store/configStore'
import { createUuid } from '@/lib/uuid'
import { EVENT_COLORS } from '@/store/settingsStore'
import {
  selectAddEvent,
  selectUpdateEvent,
  selectDeleteEvent,
  selectAddCalendar,
  selectDeleteCalendar,
  selectUpdateCalendar,
  selectCalendars,
  selectApplyEventChanges,
  withAutoCategories,
} from '@/store/calendarStore'

const selectCalDavDebugMode = (state: { caldavDebugMode: boolean }) => state.caldavDebugMode
const selectConflictResolution = (state: { conflictResolution: string }) => state.conflictResolution

class CalendarAccountCollision extends IncompleteCalendarDiscovery {}

// CalDAV URLs double as global IDs for cached events and queued edits. Reserve
// the whole selection across awaits so concurrent discoveries cannot both pass
// before either account has stored its calendars.
const reservedCalendars = new Set<string>()

function reserveCalendars(
  candidates: CalDAVCalendar[],
  protocol: CalendarProtocol = 'caldav',
  accountId?: string
): (() => void) | undefined {
  if (protocol !== 'caldav' || !candidates.length) return
  const keys = new Set(candidates.flatMap(({ id, url }) => [id, url]))
  if (
    [...keys].some((key) => reservedCalendars.has(key)) ||
    storage
      .getAllCalendars()
      .some((cal) => cal.accountId !== accountId && (keys.has(cal.id) || keys.has(cal.url)))
  ) {
    throw new CalendarAccountCollision(i18n.t('caldav:ui.calendarAccountCollision'))
  }
  for (const key of keys) reservedCalendars.add(key)
  return () => {
    for (const key of keys) reservedCalendars.delete(key)
  }
}

// Module-level guard for auto-connect (shared across all hook instances)
let autoConnectDone = false

// Module-level guard: accounts already probed for CardDAV support. useCalDAV is
// mounted by ~20 components, so without this every mount (including the churn
// when a viewport resize crosses a breakpoint and swaps whole view subtrees)
// re-ran discovery plus a full contact fetch for every address book.
const cardDavCheckedAccounts = new Set<string>()
// Module-level guard: only sync once per page session (set when timer fires, not when effect runs)
// Module-level guard: event IDs whose server DELETE is currently in flight. A
// concurrent sync must skip these — otherwise it can re-add an event the user
// just deleted (the pending-change tombstone only exists on the failure path,
// so the happy path had a resurrection window). Shared across hook instances.
const inFlightDeletes = new Set<string>()

// A push can arrive after the current run read the server's sync token.
// Wait for that snapshot to finish before invoking the normal sync path.
export function currentAccountSync(accountId: string): Promise<void> | undefined {
  return inFlightSyncs.get(accountId)?.done
}

const rollingWriteQueues = new Map<string, Promise<unknown>>()

function enqueueRollingWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = rollingWriteQueues.get(key) ?? Promise.resolve()
  const result = previous.then(task, task)
  const settled = result.then(
    () => undefined,
    () => undefined
  )
  rollingWriteQueues.set(key, settled)
  void settled.then(() => {
    if (rollingWriteQueues.get(key) === settled) rollingWriteQueues.delete(key)
  })
  return result
}

/**
 * Resources already reported as unreadable, as `calendarId|hrefKey`. They are
 * retried every cycle, so without this the same toast would repeat on each sync
 * until the server-side file is fixed.
 */
const reportedUnreadable = new Set<string>()

const MAX_RETRIES = 10

const SIGN_IN_REJECTED = 'Sign-in rejected by the server (HTTP 401)'
const STILL_PAUSED = 'Sync was incomplete, so automatic sync stays paused for this account'

/**
 * An automatic sync gave up early because its sign-in was refused. Its result
 * says nothing about a manual sync, which would have run to the end.
 */
class AutoSyncStopped extends Error {}
const cancelledReplay = new Error('Pending change cancelled')

// Check the connection again after asynchronous preparation, including a
// backend's own calendar lookup. A rename or cursor update is harmless.
function replayConnection(calendar: CalDAVCalendar, account: CalDAVAccount): () => boolean {
  const revision = credentialRevision(account.credentialId)
  return () => {
    const owner = storage.getAllAccounts().find((a) => a.id === account.id)
    const collection = storage.getAllCalendars().find((c) => c.id === calendar.id)
    return (
      collection?.accountId === account.id &&
      collection.url === calendar.url &&
      owner?.credentialId === account.credentialId &&
      owner.serverUrl === account.serverUrl &&
      owner.username === account.username &&
      owner.proxyUrl === account.proxyUrl &&
      owner.protocol === account.protocol &&
      credentialRevision(account.credentialId) === revision
    )
  }
}

/** Whether the account's current sign-in was refused and has not worked since. */
async function isSignInRejected(accountId: string): Promise<boolean> {
  const account = storage.getAccountById(accountId)
  if (!account) return false
  const credential = await Promise.resolve(getCredentialById(account.credentialId)).catch(
    () => undefined
  )
  return Boolean(
    credential && isRejected(signInKey(account.serverUrl, credential, account.proxyUrl))
  )
}

// Last-attempt timestamps for the pending-change backoff gate, keyed by change
// id. Kept here (not on the change record) so accountStorage's record shape
// stays untouched. A reload resets it, which is acceptable — a freshly opened
// app may retry immediately.
const lastAttemptAtByChangeId = new Map<string, number>()

// Server-issued Retry-After (seconds) per change id, remembered from the last
// counted failure's error (see the outer classifier). The backoff gate waits
// out max(exponential, retryAfter) so a rate-limited (429) change is not
// hammered before the server's own deadline. Cleared whenever the change is
// removed, dropped, or succeeds, mirroring lastAttemptAtByChangeId. On the
// web the header may be invisible (no Access-Control-Expose-Headers), in
// which case nothing is ever stored and the gate is pure exponential.
const retryAfterByChangeId = new Map<string, number>()

/**
 * Best-effort title for a pending change's payload, for toasts. The payload is
 * either a bare event (create/update/delete) or a { events: [...] } group
 * (move / MoveLostSourceError recovery / grouped create).
 */
function pendingChangeTitle(change: PendingChange): string {
  if (!change.data) return ''
  try {
    const parsed = JSON.parse(change.data) as { events?: unknown[] } & Record<string, unknown>
    const first =
      Array.isArray(parsed.events) && parsed.events.length > 0 ? parsed.events[0] : parsed
    return (first as CalendarEvent | undefined)?.title ?? ''
  } catch {
    return ''
  }
}

// Replace the intent before awaiting credentials. Otherwise an older replay
// can race this save, or overwrite it using its newly committed version.
function hasQueuedWrite(calendarId: string, eventId: string): boolean {
  return storage
    .getPendingChanges()
    .some(
      (c) =>
        c.eventId === eventId &&
        c.calendarId === calendarId &&
        (c.type === 'create' || c.type === 'update' || c.type === 'delete')
    )
}

/** The resource href a write for `event` targets — mirrors SyncEngine. */
function eventWriteHref(event: CalendarEvent, calendar: { url: string }): string {
  return event.resourceHref && resourceIsInCollection(event.resourceHref, calendar.url)
    ? event.resourceHref
    : `${calendar.url}${eventResourceFilename(event.id)}`
}

// A fresh tag alone says nothing about whether somebody else edited the
// resource. Compare the entire original (including exceptions and unmodelled
// fields) and use only a tag returned WITH the current body. A newer sync may
// already have replaced our cached original, so require its tag to match too.
async function replayConditional<T>(
  client: CalendarBackend,
  calendarUrl: string,
  href: string,
  etag: string,
  current: () => boolean,
  write: (tag: string) => Promise<T>,
  onConflict: (remote?: string) => void,
  reviewed = false
): Promise<{ result: T } | undefined> {
  // DAV must not turn an absent/weak validator into an unconditional write.
  // JMAP uses opaque version tokens rather than HTTP entity tags.
  if (!client.readCalendarObject || isStrongEtag(etag)) {
    try {
      return { result: await write(etag) }
    } catch (err) {
      if (!current()) return
      if ((err as { status?: number })?.status !== 412) throw err
    }
  }
  if (reviewed) {
    onConflict()
    return
  }
  const [base, remote] = await Promise.all([
    getRawIcs(href).catch(() => undefined),
    client.readCalendarObject
      ? client.readCalendarObject(calendarUrl, href)
      : client.fetchResourceByHref(href),
  ])
  if (!current()) return
  // XML multiget normalizes CRLF to LF; GET can preserve the original CRLF.
  const unchanged =
    etag &&
    base?.etag === etag &&
    base.ics &&
    base.ics.replace(/\r\n/g, '\n') === remote?.data?.replace(/\r\n/g, '\n')
  if (
    remote?.etag &&
    (!client.readCalendarObject || isStrongEtag(remote.etag)) &&
    remote.data &&
    (unchanged || useSettingsStore.getState().conflictResolution === 'local-wins')
  ) {
    try {
      return { result: await write(remote.etag) }
    } catch (err) {
      if (!current()) return
      if ((err as { status?: number })?.status !== 412) throw err
    }
  }
  onConflict(remote?.data)
}

/**
 * Build a SyncEngine bound to `calendar`, reusing `sameAccountClient` when the
 * calendar belongs to `sameAccountId` so a same-account move doesn't open a
 * second connection. Returns null when the account or its credentials are gone,
 * which callers treat as "nothing to clean up on that side".
 */
async function engineForCalendar(
  calendar: { id: string; accountId?: string },
  sameAccountClient: CalendarBackend,
  sameAccountId: string,
  ready?: () => boolean
): Promise<SyncEngine | null> {
  if (!calendar.accountId) return null
  if (calendar.accountId === sameAccountId) {
    return new SyncEngine(sameAccountClient, calendar.id)
  }
  const account = storage.getAllAccounts().find((a) => a.id === calendar.accountId)
  if (!account) return null
  const credential = await getCredentialById(account.credentialId)
  if (!credential || (ready && !ready())) return null
  const client = await createCalendarBackend(
    account.serverUrl,
    credential,
    account.proxyUrl,
    account.protocol
  )
  return new SyncEngine(client, calendar.id)
}

/**
 * Collect every event stored in the same CalDAV resource as `events`.
 *
 * Matching is on `resourceHref` ALONE. An href already identifies exactly one
 * resource in one collection, so a `calendarId` check adds nothing — and during
 * a move it is actively wrong: the modal writes the new `calendarId` to the
 * master before the CalDAV layer runs, while the detached overrides still carry
 * the old one. Filtering on it there would drop every override from the group
 * and silently strip a series' exceptions (#86).
 */
function withResourceSiblings(
  events: CalendarEvent[],
  allEvents: CalendarEvent[],
  resourceHref: string | undefined,
  excludedIds: string[] = []
): CalendarEvent[] {
  if (!resourceHref) return events

  const includedIds = new Set(events.map((event) => event.id))
  const excluded = new Set(excludedIds)
  return [
    ...events,
    ...allEvents.filter(
      (event) =>
        event.resourceHref === resourceHref && !includedIds.has(event.id) && !excluded.has(event.id)
    ),
  ]
}

/**
 * R2.7 — Find the master component a detached override belongs to.
 *
 * Matches on the local `recurrenceMasterId` first, falling back to the shared
 * UID. The UID fallback is what makes Nextcloud Tasks' split-resource writes
 * work: it PUTs the exception to a *separate* href, so the pair can arrive with
 * no href in common and only the UID to tie them together.
 */
function findRecurrenceMaster(override: CalendarEvent): CalendarEvent | undefined {
  return useCalendarStore.getState().events.find(
    (candidate) =>
      !candidate.recurrenceId &&
      // Scoped to the same collection and component type. This feeds a group
      // write that rewrites the matched master's whole resource, so a loose
      // match here corrupts an unrelated calendar object — a bare id/uid
      // comparison would happily pair a task override with a VEVENT of the
      // same uid in another calendar.
      candidate.calendarId === override.calendarId &&
      candidate.type === override.type &&
      (candidate.id === override.recurrenceMasterId ||
        (Boolean(override.uid) && candidate.uid === override.uid))
  )
}

/**
 * Parse every fetched CalDAV resource into events, pairing each with the
 * resource href it came from, and cache inline attachments in IndexedDB.
 * The href is what lets us detect UID collisions across independent resources
 * (issue #22) — the same logic both sync paths need.
 */
interface CollectParsedResult {
  items: ParsedWithHref[]
  /**
   * True when at least one fetched resource had a body but yielded zero
   * parsed components — i.e. ICAL.parse (or a VEVENT/VTODO/VJOURNAL mapper)
   * threw and the failure was swallowed by parseICALData. Such a resource
   * still exists on the server; it just couldn't be read. Callers must NOT
   * treat this calendar's listing as authoritative for deletions this cycle,
   * or the corresponding local event would be deleted even though it is
   * still present remotely (data loss).
   */
  hadParseFailures: boolean
  /**
   * The resources behind `hadParseFailures`. Unreadable is a property of one
   * resource, so only local events stored at one of these hrefs are in doubt;
   * every other event can still be reconciled against the listing (#228).
   */
  failedHrefs: string[]
}

async function collectParsedWithHref(
  fetchedEvents: { url: string; data: string; etag?: string }[],
  calendarId: string
): Promise<CollectParsedResult> {
  const result: ParsedWithHref[] = []
  let hadParseFailures = false
  const failedHrefs: string[] = []
  // A pull precedes replay. Don't replace the original bytes (or inline
  // attachments) behind a pending write with the version we must compare.
  const pendingHrefs = new Set<string>()
  for (const change of storage.getPendingChanges()) {
    if (change.calendarId !== calendarId || !change.data) continue
    if (change.type !== 'update' && change.type !== 'delete') continue
    try {
      const event = JSON.parse(change.data) as CalendarEvent
      if (event.resourceHref) pendingHrefs.add(hrefKey(event.resourceHref))
    } catch {
      // A damaged queue entry must not prevent other resources from syncing.
    }
  }
  for (const eventData of fetchedEvents) {
    if (!eventData.data || !eventData.data.trim()) {
      hadParseFailures = true
      failedHrefs.push(eventData.url)
      continue
    }

    // Keep the server's own bytes so a later save can patch them instead of
    // rebuilding the resource from the modelled subset (which drops GEO, X-
    // properties, alarm detail, attendee parameters — see rawIcsStore).
    //
    // This is the only place both live fetch paths meet: `addAccount`'s
    // initial import and `syncAccount`'s recurring sync. `SyncEngine.fullSync`
    // looks like the natural home for it but has no callers.
    //
    // Non-fatal: failing to cache an original must never break a sync, it just
    // costs a fall back to the previous from-scratch behaviour.
    const pending = pendingHrefs.has(hrefKey(eventData.url))
    if (!pending) {
      await putRawIcs(eventData.url, calendarId, eventData.data, eventData.etag).catch(() => {})
    }

    const parsed = await parseICALDataAsyncWithStatus(eventData.data, calendarId)
    if (parsed.hadParseFailures) {
      hadParseFailures = true
      failedHrefs.push(eventData.url)
    }
    for (let parsedEvent of parsed.events) {
      // Cache inline attachments in IndexedDB, keep only metadata in the store
      if (parsedEvent.attachments && parsedEvent.attachments.length > 0) {
        const hasInline = parsedEvent.attachments.some((att) => att.href.startsWith('data:'))
        if (hasInline) {
          if (!pending) await putAttachments(parsedEvent.id, parsedEvent.attachments)
          parsedEvent = {
            ...parsedEvent,
            attachments: parsedEvent.attachments.map((att) => ({
              ...att,
              href: att.href.startsWith('data:') ? '' : att.href,
            })),
          }
        }
      }
      result.push({
        event: {
          ...parsedEvent,
          resourceHref: eventData.url,
          etag: eventData.etag,
        },
        href: eventData.url,
      })
    }
  }
  return { items: result, hadParseFailures, failedHrefs }
}

/**
 * Remember who the account's user is to the server's scheduling, so an event
 * they invite people to can name them as its ORGANIZER (RFC 5545 §3.8.4.3).
 *
 * Best effort: it never fails a connect or a sync. A server that could not be
 * asked leaves the account untouched, and the next sync asks again. An answer
 * without a `mailto:` address is stored as `null`, so it is not asked for on
 * every sync.
 */
async function rememberCalendarUser(client: CalendarBackend, accountId: string): Promise<void> {
  if (!client.fetchCalendarUser) return
  const user = await client.fetchCalendarUser().catch(() => null)
  if (!user) return
  storage.updateAccount(accountId, {
    calendarUserAddress: user.address,
    principalDisplayName: user.displayName,
  })
}

/** Human-readable identifier for sync logging. */
function calendarLabel(cal: { name?: string; id: string }): string {
  return cal.name || cal.id
}

/**
 * Wrap a write so it registers a progress task for as long as it is in flight.
 *
 * These calls go over the network to someone else's server, and a slow one
 * otherwise looks like the app has locked up: the modal has already closed and
 * nothing else says the write is still running.
 */
function tracked<A extends unknown[], R>(
  label: string,
  fn: (...args: A) => Promise<R>
): (...args: A) => Promise<R> {
  return (...args: A) => {
    if (!isWriter()) return Promise.reject(new Error('Editing is active in another tab'))
    return isProgressOwned() ? fn(...args) : withProgress(label, () => fn(...args))
  }
}

export interface AddAccountOptions extends ConnectionOptions {
  collections?: CollectionSelection
  onProtocolDetected?: (protocol: CalendarProtocol) => void
  provisioned?: boolean
}

export interface UseCalDAVReturn {
  accounts: CalDAVAccount[]
  calendars: CalDAVCalendar[]
  syncState: SyncState
  provisioningFailed: boolean
  retryProvisioning: () => Promise<void>
  addAccount: (
    serverUrl: string,
    username: string,
    password: string,
    name: string,
    proxyUrl?: string | null,
    customHeaders?: Record<string, string>,
    options?: AddAccountOptions
  ) => Promise<void>
  removeAccount: (accountId: string) => Promise<void>
  updateAccount: (
    accountId: string,
    updates: {
      collections?: CollectionSelection
      name: string
      serverUrl: string
      username: string
      /** Blank/undefined keeps the currently stored password. */
      password?: string
      proxyUrl?: string | null
      customHeaders?: Record<string, string>
    }
  ) => Promise<void>
  testAccount: (accountId: string) => Promise<ProbeResult>
  syncAccount: (accountId: string, manual?: boolean) => Promise<void>
  syncAll: (options?: { active?: () => boolean; accountIds?: string[] }) => Promise<void>
  /** Clear every CalDAV change cursor, then sync everything from scratch. Waits
   *  out an in-flight sync first so it cannot re-commit the old cursors. */
  resyncAll: () => Promise<void>
  createEvent: (calendarId: string, event: CalendarEvent) => Promise<void>
  updateEvent: (calendarId: string, event: CalendarEvent) => Promise<void>
  createEventGroup: (calendarId: string, events: CalendarEvent[]) => Promise<void>
  saveRollingTaskCompletion: (calendarId: string, plan: RollingWritePlan) => Promise<void>
  saveRecurrenceOverride: (
    calendarId: string,
    master: CalendarEvent,
    exception: CalendarEvent | null,
    removedExceptionIds?: string[]
  ) => Promise<void>
  deleteEvent: (calendarId: string, eventId: string) => Promise<void>
  deleteEventByHref: (calendarId: string, href: string) => Promise<void>
  retryAllFailedSyncs: () => Promise<{ succeeded: number; failed: number }>
  createCalendar: (accountId: string, options: CreateCalendarOptions) => Promise<CalDAVCalendar>
  updateCalendar: (calendarId: string, options: UpdateCalendarOptions) => Promise<void>
  deleteCalendarFromServer: (calendarId: string) => Promise<void>
}

/**
 * Reads the app-wide CalDAV instance provided by `CalDAVProvider`.
 *
 * This is the hook components should use. Constructing a second instance with
 * `useCalDAVInstance` duplicates its mount-time work (account load, CardDAV
 * probe, pending-change timer) rather than sharing it.
 */
export function useCalDAV(): UseCalDAVReturn {
  const ctx = useContext(CalDAVContext)
  if (!ctx) {
    throw new Error('useCalDAV must be used inside a <CalDAVProvider>')
  }
  return ctx
}

/**
 * Builds a CalDAV instance. Call this exactly once, from `CalDAVProvider` —
 * everything else goes through `useCalDAV`.
 */
export function useCalDAVInstance(): UseCalDAVReturn {
  const writer = useTabWriter()
  const [accounts, setAccounts] = useState<CalDAVAccount[]>([])
  const [calendars, setCalendars] = useState<CalDAVCalendar[]>([])
  const [syncState, setSyncState] = useState<SyncState>({
    status: 'idle',
    lastSyncAt: null,
    error: null,
    pendingChanges: 0,
    conflicts: [],
  })

  const storeAddEvent = useCalendarStore(selectAddEvent)
  const storeUpdateEvent = useCalendarStore(selectUpdateEvent)
  const storeDeleteEvent = useCalendarStore(selectDeleteEvent)
  const storeAddCalendar = useCalendarStore(selectAddCalendar)
  const storeDeleteCalendar = useCalendarStore(selectDeleteCalendar)
  const storeUpdateCalendar = useCalendarStore(selectUpdateCalendar)
  const storeCalendars = useCalendarStore(selectCalendars)
  const applyEventChanges = useCalendarStore(selectApplyEventChanges)
  const caldavDebugMode = useSettingsStore(selectCalDavDebugMode)
  const conflictResolution = useSettingsStore(selectConflictResolution)

  // Independent triggers and manual sync share one replay at a time.
  const processPendingChanges = useCallback(async () => {
    if (!hasSyncAccess() || replay.running) return
    const finish = beginTabWork()
    replay.running = true

    try {
      // Never attempt network writes while the browser reports offline. The
      // client would throw "No network connection" for every change anyway;
      // skipping the whole cycle keeps the queue untouched (no retryCount
      // churn) and the writes land when the network returns.
      if (!navigator.onLine) return

      const changes = storage.getPendingChanges()
      if (changes.length === 0) return

      if (caldavDebugMode) {
        console.log(`[CalDAV] Processing ${changes.length} pending changes...`)
      }

      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()

      let succeeded = 0
      let failed = 0

      for (const change of changes) {
        if (!hasSyncAccess()) break
        // A later edit can replace this snapshot at any await, including
        // while a previous entry in this batch was being processed.
        const current = (): boolean =>
          storage.getPendingChanges().some(
            (c) => c.id === change.id && !c.conflict && c.type === change.type && c.data === change.data
          )
        if (change.conflict || !current()) continue
        // Bug 18 fix: enforce retry limit
        if (change.retryCount >= MAX_RETRIES) {
          console.warn(
            `[CalDAV] Dropping pending change ${change.id} after ${MAX_RETRIES} retries (type=${change.type}, eventId=${change.eventId})`
          )
          if (change.type === 'delete-href') {
            // Dropping this silently leaves a duplicate of a moved event sitting
            // in its old calendar, which then reappears on the next sync with no
            // explanation. Say so instead.
            const staleCalendar = allCalendars.find((c) => c.id === change.calendarId)
            showToast(
              staleCalendar
                ? i18n.t('errors:pending.staleCopyWithCalendar', { calendar: staleCalendar.name })
                : i18n.t('errors:pending.staleCopyNoCalendar')
            )
          } else if (change.type === 'move') {
            // A move that never lands leaves the event stranded in its old
            // calendar with a 'failed' sync status and no explanation. Say so.
            const title = pendingChangeTitle(change) || i18n.t('errors:pending.event')
            const targetCalendar = allCalendars.find((c) => c.id === change.calendarId)
            showToast(
              targetCalendar
                ? i18n.t('errors:pending.moveFailedWithCalendar', {
                    title,
                    calendar: targetCalendar.name,
                  })
                : i18n.t('errors:pending.moveFailedNoCalendar', { title })
            )
          } else {
            // create / update / delete carry user content — dropping them
            // silently would orphan the edit with no explanation. The change
            // itself is lost from the queue, but the local event stays in the
            // store with syncStatus 'failed', so the user can see it and edit
            // again.
            showToast(pendingChangeDropMessage(change.type, pendingChangeTitle(change)))
          }
          lastAttemptAtByChangeId.delete(change.id)
          retryAfterByChangeId.delete(change.id)
          storage.removePendingChange(change.id)
          failed++
          continue
        }

        // Exponential backoff: a change that failed with a countable error
        // waits out its window before the next attempt. Skipped changes are
        // neither counted nor dropped. A retryCount of 0 (fresh edit, or a
        // coalesced replacement) always attempts immediately.
        const lastAttempt = lastAttemptAtByChangeId.get(change.id)
        // A server Retry-After (remembered from the last counted failure)
        // acts as a lower bound on the wait — honor it even when the
        // exponential schedule would already have elapsed.
        const retryAfterMs = (retryAfterByChangeId.get(change.id) ?? 0) * 1000
        if (
          change.retryCount > 0 &&
          lastAttempt !== undefined &&
          Date.now() - lastAttempt < Math.max(backoffDelayMs(change.retryCount), retryAfterMs)
        ) {
          continue
        }

        const calendar = allCalendars.find((c) => c.id === change.calendarId)
        const account = allAccounts.find((a) => a.id === calendar?.accountId)
        // Missing discovery data or temporarily locked credentials are not
        // failed server writes. Explicit removals retire their own entries.
        if (!calendar || !account) continue
        const connected = replayConnection(calendar, account)
        let sourceConnected = () => true
        const ready = () => hasSyncAccess() && current() && connected() && sourceConnected()
        if (!ready()) continue
        let started = false
        let atomicMove = false
        const beforeWrite = () => {
          // A two-step move must finish cleanup or UID-conflict recovery once
          // started. An atomic move has no source cleanup; a rejected attempt
          // does not authorize another write after losing access.
          if (started && change.type === 'move' && !atomicMove) return
          if (!ready()) throw cancelledReplay
          started = true
        }
        const credential = await Promise.resolve(getCredentialById(account.credentialId)).catch(
          () => undefined
        )
        if (!credential || !ready()) continue
        try {
          const client = await createCalendarBackend(
            account.serverUrl,
            credential,
            account.proxyUrl,
            account.protocol
          )
          if (!ready()) continue
          const engine = new SyncEngine(client, change.calendarId, beforeWrite)
          const pauseConflict = (remote?: string): void => {
            // Keep the durable payload AND its reconciliation guard until
            // another edit or explicit conflict resolution. No repeated background toasts.
            storage.setPendingConflict(change.id, true)
            storeUpdateEvent(change.eventId, { syncStatus: 'failed' })
            lastAttemptAtByChangeId.delete(change.id)
            retryAfterByChangeId.delete(change.id)
            if (useSettingsStore.getState().conflictResolution === 'ask') {
              const conflict: ConflictInfo = {
                eventId: change.eventId,
                localVersion: change.data,
                serverVersion: remote,
                resolution: 'ask',
              }
              setSyncState((prev) => ({
                ...prev,
                conflicts: [
                  ...prev.conflicts.filter((c) => c.eventId !== change.eventId),
                  conflict,
                ],
              }))
            }
            showToast(
              i18n.t(
                change.type === 'delete'
                  ? 'errors:pending.staleEtagDeleteConflict'
                  : 'errors:pending.staleEtagUpdateConflict',
                {
                  title: pendingChangeTitle(change) || i18n.t('errors:pending.thisEvent'),
                }
              )
            )
            failed++
          }

          switch (change.type) {
            case 'create': {
              // Payload may be a bare event (legacy) or a { events: [...] }
              // group from the MoveLostSourceError recovery — a re-created
              // recurrence series must write every member in one resource or
              // its detached overrides are dropped.
              const raw = JSON.parse(change.data || '{}')
              const events = (Array.isArray(raw?.events) ? raw.events : [raw]) as CalendarEvent[]
              const event = events[0]
              const { url, etag } =
                events.length > 1
                  ? await engine.putEventGroup(events.map((e) => ({ ...e, sequence: 0 })))
                  : await engine.pushEvent({ ...event, sequence: 0 })
              if (!current()) {
                storage.rebasePendingWrite(change, url, etag)
                continue
              }
              storeUpdateEvent(change.eventId, { resourceHref: url, etag, syncStatus: 'synced' })
              for (const groupedEvent of events.slice(1)) {
                storeUpdateEvent(groupedEvent.id, {
                  resourceHref: url,
                  etag,
                  syncStatus: 'synced',
                })
              }
              break
            }
            case 'update': {
              const event = JSON.parse(change.data || '{}') as CalendarEvent
              const state = useCalendarStore.getState()
              const uid = event.uid || event.id
              const overrides = !event.recurrenceId
                ? state.events.filter(
                    (candidate) =>
                      candidate.calendarId === change.calendarId &&
                        (!candidate.resourceHref ||
                          candidate.resourceHref === event.resourceHref) &&
                      Boolean(candidate.recurrenceId) &&
                      (candidate.uid === uid || candidate.recurrenceMasterId === event.id)
                  )
                : []
              const groupedEvents = withResourceSiblings(
                [event, ...overrides],
                state.events,
                event.resourceHref
              )
              const useGroup =
                groupedEvents.length > 1 &&
                groupedEvents.some((candidate) => !candidate.recurrenceId)
              const masterForHref =
                groupedEvents.find((candidate) => !candidate.recurrenceId) ?? event
              // Only the queued base (or a known predecessor's acknowledgement)
              // authorizes this write. A live tag may belong to another edit.
              const response = await replayConditional(
                client,
                calendar.url,
                eventWriteHref(masterForHref, calendar),
                event.etag || '',
                ready,
                (tag) =>
                  useGroup
                    ? engine.updateEventGroup(groupedEvents, tag)
                    : engine.updateEvent({ ...event, etag: tag }, tag),
                pauseConflict,
                change.reviewed
              )
              if (!response) continue
              const { url, etag } = response.result
              if (!current()) {
                storage.rebasePendingWrite(change, url, etag)
                continue
              }
              for (const groupedEvent of groupedEvents) {
                  storeUpdateEvent(groupedEvent.id, {
                    resourceHref: url,
                    etag,
                    syncStatus: 'synced',
                  })
              }
              break
            }
            case 'move': {
              const parsed = JSON.parse(change.data || '{}') as MovePendingData
              const events = (parsed.events ?? []) as CalendarEvent[]
              if (events.length === 0) break

              const sourceCalendar = allCalendars.find((c) => c.id === parsed.sourceCalendarId)
              // Source unresolvable (account removed mid-flight): retry rather
              // than push a half-move.
              const sourceAccount = allAccounts.find((a) => a.id === sourceCalendar?.accountId)
              if (!sourceCalendar || !sourceAccount) continue
              sourceConnected = replayConnection(sourceCalendar, sourceAccount)
              if (!ready()) continue
              const sourceEngine = await engineForCalendar(sourceCalendar, client, account.id, ready)
              if (!sourceEngine || !ready()) continue
              atomicMove = Boolean(
                parsed.sourceHref &&
                engine.supportsAtomicMove &&
                engine.sharesBackendWith(sourceEngine)
              )

              let result: MoveResult
              try {
                result = await moveEventGroup(events, {
                  targetEngine: engine,
                  sourceEngine,
                  sourceHref: parsed.sourceHref,
                  sourceEtag: parsed.sourceEtag,
                })
              } catch (err) {
                if (err instanceof MoveLostSourceError) {
                  // The source was deleted to satisfy a UID-conflict server but
                  // the destination write then failed: replaying a move has
                  // nothing to move. Re-create at the destination instead (the
                  // same recovery the live path uses) and consume this change
                  // so the doomed move stops retrying.
                  // Serialise the WHOLE group (master + detached overrides),
                  // not just the master: a series with RECURRENCE-ID
                  // exceptions must be re-created as one resource or its
                  // overrides are lost forever.
                  storage.addPendingChange({
                    type: 'create',
                    eventId: change.eventId,
                    calendarId: change.calendarId,
                    data: JSON.stringify({
                      events: events.map((e) => ({
                        ...e,
                        resourceHref: undefined,
                        etag: undefined,
                      })),
                    }),
                  })
                  storeUpdateEvent(change.eventId, { syncStatus: 'failed' })
                  break
                }
                throw err
              }
              for (const id of result.memberIds) {
                storeUpdateEvent(id, {
                  calendarId: change.calendarId,
                  resourceHref: result.url,
                  etag: result.etag,
                  syncStatus: 'synced',
                })
              }
              if (!result.sourceDeleted && parsed.sourceHref) {
                storage.addPendingChange({
                  type: 'delete-href',
                  eventId: change.eventId,
                  calendarId: sourceCalendar.id,
                  data: JSON.stringify({
                    href: parsed.sourceHref,
                    etag: parsed.sourceEtag,
                    memberIds: result.memberIds,
                  }),
                })
              }
              break
            }
            case 'delete-href': {
              // Removes ONE leftover resource after a move. Deliberately does
              // not touch the store: the event still exists, it just lives at a
              // different href now. Using 'delete' here would erase it.
              const parsed = JSON.parse(change.data || '{}') as DeleteHrefPendingData
              if (!parsed.href) break
              try {
                // Unconditional DELETE: the href belongs to the moved event's
                // own old resource, and replaying the pre-move etag would 412
                // forever on a strict server that touched it meanwhile — an
                // unrecoverable death-loop. A conditional delete buys nothing
                // when the resource is being discarded anyway.
                await engine.deleteEvent(parsed.href, '')
              } catch (err) {
                const status = (err as { status?: number } | undefined)?.status
                // Already gone is the outcome we wanted.
                if (status !== 404 && status !== 410) throw err
              }
              break
            }
            case 'delete': {
              let pendingEvent: CalendarEvent | undefined
              // Try to get etag from pending change data first (for broken events),
              // then from the live store
              let etag = ''
              if (change.data) {
                try {
                  pendingEvent = JSON.parse(change.data) as CalendarEvent
                  etag = pendingEvent.etag || ''
                } catch {
                  /* ignore parse errors */
                }
              }
              const eventUrl =
                pendingEvent?.resourceHref ||
                `${calendar.url}${eventResourceFilename(change.eventId)}`
              if (!pendingEvent) {
                const eventInStore = useCalendarStore
                  .getState()
                  .events.find((e) => e.id === change.eventId)
                etag = eventInStore?.etag || ''
              }
              if (caldavDebugMode) {
                console.log('[CalDAV] Deleting event from server:', eventUrl, 'etag:', etag)
              }
              const response = await replayConditional(
                client,
                calendar.url,
                eventUrl,
                etag,
                ready,
                (tag) => engine.deleteEvent(eventUrl, tag),
                pauseConflict,
                change.reviewed
              )
              if (!response || !current()) continue
              // Remove from the store: a failed delete re-adds the event with
              // syncStatus='failed' (see deleteEventFn catch), so on a successful
              // retry we must clear it or it lingers as a ghost (gone on server,
              // still local).
              storeDeleteEvent(change.eventId)
              break
            }
          }

          if (!current()) continue

          storage.removePendingChange(change.id)
          retryAfterByChangeId.delete(change.id)
          succeeded++
        } catch (err) {
          // Obsolete or cancelled preparation does not consume retry budget.
          if (err === cancelledReplay || !current() || (!started && !ready())) continue
          const disposition = classifyPendingChangeError(err, change.type)
          switch (disposition.kind) {
            case 'retry':
              // Transient network/offline: never count toward MAX_RETRIES and
              // never drop — the change carries user content.
              failed++
              break
            case 'retry-counted':
            case 'stale-etag': {
              // 'stale-etag' reaches here only when the in-case recovery could
              // not fetch a fresh etag — count it and retry later.
              storage.updatePendingChangeRetry(change.id)
              lastAttemptAtByChangeId.set(change.id, Date.now())
              // A 429 (or any rate-limited response) may carry Retry-After —
              // the server's own minimum wait. Remember it per change so the
              // backoff gate honors it on the next cycle.
              const retryAfter = (err as { retryAfter?: number } | undefined)?.retryAfter
                if (
                  typeof retryAfter === 'number' &&
                  Number.isFinite(retryAfter) &&
                  retryAfter > 0
                ) {
                retryAfterByChangeId.set(change.id, retryAfter)
              }
              failed++
              break
            }
            case 'drop': {
              showToast(
                pendingChangeDropMessage(
                  change.type,
                  pendingChangeTitle(change),
                  disposition.message
                )
              )
              lastAttemptAtByChangeId.delete(change.id)
              retryAfterByChangeId.delete(change.id)
              storage.removePendingChange(change.id)
              failed++
              break
            }
          }
        }
      }

      const remaining = storage.getPendingChanges()
      setSyncState((prev) => ({ ...prev, pendingChanges: remaining.length }))

      console.log(
        `[CalDAV] Pending changes processed: ${succeeded} succeeded, ${failed} failed, ${remaining.length} remaining`
      )
      return { succeeded, failed }
    } finally {
      finish()
      replay.running = false
    }
  }, [storeUpdateEvent, storeDeleteEvent])

  // Retry pending changes on mount, on a 30-second interval, and the moment
  // the browser says the network is back — waiting out the rest of the tick
  // after reconnecting is the one time the delay is both avoidable and obvious.
  useEffect(() => {
    if (!writer) return
    processPendingChanges()

    const interval = setInterval(() => {
      processPendingChanges()
    }, 30000)
    const onOnline = (): void => {
      processPendingChanges()
    }
    window.addEventListener('online', onOnline)
    return () => {
      clearInterval(interval)
      window.removeEventListener('online', onOnline)
    }
  }, [processPendingChanges, writer])

  useEffect(() => {
    const loadedAccounts = storage.getAllAccounts()
    const loadedCalendars = storage.getAllCalendars()
    setAccounts(loadedAccounts)
    setCalendars(loadedCalendars)

    if (!writer || !isWriter()) return
    const existingIds = storeCalendars.map((c) => c.id)
    for (const cal of loadedCalendars) {
      // Skip the Calino Settings calendar — it's hidden from the UI
      const isSettingsCal = cal.name === 'Calino Settings' || cal.url?.includes('calino-settings')
      const caldavDebugMode = useSettingsStore.getState().caldavDebugMode
      if (isSettingsCal && !caldavDebugMode) continue

      if (!existingIds.includes(cal.id)) {
        storeAddCalendar({
          id: cal.id,
          name: cal.name,
          color: cal.color,
          isVisible: cal.isVisible,
          isDefault: cal.isDefault,
          accountId: cal.accountId,
          showTasksInViews: true,
          supportedComponents: cal.supportedComponents,
          readOnly: cal.readOnly,
        })
      }
    }

    const pending = storage.getPendingChanges()
    setSyncState((prev) => ({ ...prev, pendingChanges: pending.length }))

    // Check for CardDAV support on existing accounts
    const checkCardDAV = async (): Promise<void> => {
      for (const account of loadedAccounts) {
        if (cardDavCheckedAccounts.has(account.id)) continue
        cardDavCheckedAccounts.add(account.id)
        // The probe below exists only to switch contacts on, and it downloads a whole
        // address book to do it. Once they are on there is nothing left to learn.
        if (useSettingsStore.getState().contactsEnabled) continue
        try {
          const credential = await getCredentialById(account.credentialId)
          if (!credential) continue
          const { createContactsBackend } = await import('@/features/carddav/client/createBackend')
          const carddavClient = await createContactsBackend(
            account.serverUrl,
            credential,
            account.proxyUrl,
            account.protocol
          )
          const addressBooks = selectedCollections(
            await carddavClient.fetchAddressBooks(),
            account.collections?.books
          )
          if (addressBooks.length > 0) {
            let hasContacts = false
            for (const book of addressBooks) {
              try {
                const contacts = await carddavClient.fetchContacts(book)
                if (contacts.length > 0) {
                  hasContacts = true
                  break
                }
              } catch {
                // ignore per-book errors
              }
            }
            const { contactsEnabled, updateSettings } = useSettingsStore.getState()
            if (!contactsEnabled && hasContacts) {
              console.log('[CalDAV] Enabling contacts (found contacts in address books)')
              updateSettings({ contactsEnabled: true })
            }
          }
        } catch (err) {
          console.warn('[CalDAV] CardDAV check failed:', err)
        }
      }
    }
    void trackTabWork(checkCardDAV())
  }, [writer])

  const addAccount = useCallback(
    async (
      serverUrl: string,
      username: string,
      password: string,
      name: string,
      proxyUrl?: string | null,
      customHeaders: Record<string, string> = {},
      options: AddAccountOptions = {}
    ): Promise<void> => {
      setSyncState((prev) => ({ ...prev, status: 'syncing', error: null }))
      useCalDAVSyncStore.getState().setStatus('syncing')

      // A first connect can run for minutes on a large account, so it narrates
      // itself: which stage, and how far through the calendars it is.
      const progress = useProgressStore.getState()
      const progressId = progress.begin(i18n.t('caldav:ui.connecting'))
      const reportProgress = (patch: { label?: string; done?: number; total?: number }): void =>
        useProgressStore.getState().update(progressId, patch)

      let releaseCalendars: (() => void) | undefined
      try {
        console.log('[CalDAV] addAccount: probing server...', serverUrl)
        // probeConnection handles discovery, the PROPFIND, and the base-URL
        // fallback in one pass, and reports *why* a failure happened.
        const probe = await probeConnection(
          serverUrl,
          username,
          password,
          proxyUrl,
          undefined,
          customHeaders,
          options
        )
        console.log('[CalDAV] addAccount: probe result:', probe.ok, probe.status ?? '')

        if (!probe.ok) {
          throw new CalDAVConnectionError(
            probe.error ?? 'Failed to connect to server. Please check your credentials.',
            probe.hint,
            probe.code
          )
        }

        const discoveredUrl = probe.resolvedUrl ?? serverUrl.replace(/\/$/, '')

        if (
          options.provisioned &&
          storage
            .getAllAccounts()
            .some((account) => account.serverUrl === discoveredUrl && account.username === username)
        ) {
          setSyncState((prev) => ({ ...prev, status: 'idle' }))
          useCalDAVSyncStore.getState().setStatus('idle')
          return
        }

        // A server can answer the probe before its calendar list is available.
        // Keep discovery in memory so retries cannot leave orphaned credentials.
        const draft = { serverUrl: discoveredUrl, username, password, customHeaders }
        const detectedProtocol: CalendarProtocol = probe.protocol ?? 'caldav'
        options.onProtocolDetected?.(detectedProtocol)
        console.log('[CalDAV] addAccount: creating client...')
        const client = await createCalendarBackend(
          discoveredUrl,
          { id: 'discovery', ...draft },
          proxyUrl,
          detectedProtocol,
          { fresh: true }
        )
        reportProgress({ label: i18n.t('caldav:progress.lookingForCalendars') })
        console.log('[CalDAV] addAccount: fetching calendars...')
        const serverCalendars = selectedCollections(
          await client.fetchCalendars(),
          options.collections?.calendars
        )
        console.log('[CalDAV] addAccount: found', serverCalendars.length, 'calendars')

        releaseCalendars = reserveCalendars(serverCalendars, detectedProtocol)
        const credential = await saveCredentials(draft)
        const newAccount = storage.saveAccount({
          collections: options.collections,
          name,
          serverUrl: discoveredUrl,
          protocol: detectedProtocol,
          proxyUrl: proxyUrl || null,
          username,
          credentialId: credential.id,
          ...(options.provisioned ? { provisionedServerUrl: serverUrl } : {}),
        })
        await rememberCalendarUser(client, newAccount.id)

        for (const cal of serverCalendars) {
          // Store the collection without its change cursors. The tokens the
          // server just handed us describe state we have not imported yet — if
          // the import below fails halfway, a stored token would let the next
          // sync skip straight to "nothing changed" and the missing events
          // would never arrive. They are persisted after the import instead.
          storage.saveCalendar({
            ...cal,
            ctag: null,
            syncToken: null,
            accountId: newAccount.id,
          })
          // Hide the Calino Settings calendar from the sidebar (unless debug mode)
          const isSettingsCal =
            cal.name === 'Calino Settings' || cal.url?.includes('calino-settings')
          const caldavDebugMode = useSettingsStore.getState().caldavDebugMode
          if (!isSettingsCal || caldavDebugMode) {
            storeAddCalendar({
              id: cal.id,
              name: cal.name,
              color: cal.color,
              isVisible: cal.isVisible,
              isDefault: cal.isDefault,
              accountId: newAccount.id,
              showTasksInViews: true,
              supportedComponents: cal.supportedComponents,
              readOnly: cal.readOnly,
            })
          }
        }

        releaseCalendars?.()
        releaseCalendars = undefined
        const storedCalendars = storage.getAllCalendars()
        const allCalendarsInStore = useCalendarStore.getState().calendars
        // Exclude the hidden Calino Settings calendar — it's never added to
        // the visible calendar store, so picking it as "first" would leave
        // no calendar actually marked default and fall back to Offline.
        const firstVisibleCal = serverCalendars.find(
          (cal) => cal.name !== 'Calino Settings' && !cal.url?.includes('calino-settings')
        )
        if (firstVisibleCal) {
          for (const cal of allCalendarsInStore) {
            if (cal.isDefault) {
              storeUpdateCalendar(cal.id, { isDefault: false })
            }
          }
          for (const cal of storedCalendars) {
            if (cal.isDefault) {
              storage.updateCalendar(cal.id, { isDefault: false })
            }
          }
          const storeCalId = storedCalendars.find((c) => c.url === firstVisibleCal.url)?.id
          if (storeCalId) {
            storeUpdateCalendar(storeCalId, { isDefault: true })
            storage.updateCalendar(storeCalId, { isDefault: true })
          }
        }

        setAccounts(storage.getAllAccounts())
        setCalendars(storage.getAllCalendars())

        // Read fresh state at call time to avoid stale closures
        const accountState = useCalendarStore.getState()
        const accountExistingEvents = accountState.events
        const accountExistingEventIds = new Set(accountExistingEvents.map((e) => e.id))
        const accountStoreCategories = accountState.categories

        const start = '1970-01-01T00:00:00.000Z'
        const end = addDays(new Date(), 365).toISOString()
        const newCategoryNames: string[] = []
        const pendingUpserts: CalendarEvent[] = []
        let eventsAdded = 0

        // Fresh connect — re-derive duplicate-UID issues from scratch (#22).
        useCalendarStore.getState().clearDuplicateUidIssues()

        // Fetch the calendars concurrently before processing any of them. This
        // is a fresh connect, so unlike syncAccount there are no pending local
        // changes to snapshot between fetch and reconcile — nothing depends on
        // the fetches being interleaved with the store writes below. Serially
        // this was one full round-trip per calendar.
        //
        // Bounded rather than all-at-once: each fetchEvents is itself three
        // REPORTs (VEVENT/VTODO/VJOURNAL), so an account with a dozen
        // collections would open dozens of simultaneous requests against a
        // server that is often a single-process Radicale. Results stay in
        // calendar order, which the dedup below depends on.
        // Two stages of work per calendar — download, then parse and store —
        // so the bar keeps moving instead of stalling at the halfway point.
        const progressTotal = serverCalendars.length * 2
        let progressDone = 0
        reportProgress({
          label: i18n.t('caldav:progress.downloadingCalendars', { count: serverCalendars.length }),
          done: 0,
          total: progressTotal,
        })

        const fetchedPerCalendar = await mapWithConcurrency(
          serverCalendars,
          CALDAV_FETCH_CONCURRENCY,
          async (cal) => {
            console.log('[CalDAV] addAccount: fetching events for', cal.name, cal.url)
            const fetched = unwrapFetchEvents(await client.fetchEvents(cal.url, start, end))
            progressDone++
            reportProgress({ done: progressDone })
            console.log(
              '[CalDAV] addAccount: got',
              fetched.objects.length,
              'event objects for',
              cal.name
            )
            return {
              cal,
              fetchedEvents: fetched.objects,
              hadComponentFailures: fetched.hadComponentFailures,
            }
          }
        )

        // Store writes stay serial and in calendar order, so the
        // already-seen-this-pass dedup below behaves exactly as before.
        // A resource that could not be parsed is still present on the server,
        // but its absence from the parsed list is not evidence of deletion.
        // Keep that state per calendar so its cursor cannot skip the resource
        // on the next sync.
        const calendarsWithParseFailures = new Set<string>()
        for (const { cal, fetchedEvents } of fetchedPerCalendar) {
          reportProgress({
            label: i18n.t('caldav:progress.importingCalendar', { name: calendarLabel(cal) }),
          })
          const { items: parsedWithHref, hadParseFailures } = await collectParsedWithHref(
            fetchedEvents,
            cal.id
          )
          if (hadParseFailures) calendarsWithParseFailures.add(cal.id)

          // Detect independent events illegally sharing a UID across resources.
          // Keep one deterministically; record the rest as data issues (#22).
          const { issues, skip } = detectUidCollisions(parsedWithHref)
          for (const issue of issues) {
            useCalendarStore.getState().addDuplicateUidIssue(issue)
          }

          for (const item of parsedWithHref) {
            const parsedEvent = item.event
            // Skip collision "losers" so they don't overwrite the kept event.
            if (skip.has(item)) continue

            // Bug 31 fix: do not filter categories by UUID pattern.
            // Let users see all categories from their CalDAV server.
            if (parsedEvent.categories) {
              for (const catName of parsedEvent.categories) {
                const existingCat = accountStoreCategories.find((c) => c.name === catName)
                if (!existingCat && !newCategoryNames.includes(catName)) {
                  newCategoryNames.push(catName)
                }
              }
            }

            // Same UID can appear in more than one calendar on the server
            // (e.g. mirrored into a scheduling/aggregate collection) — treat
            // any id already seen this sync pass as an update, not a fresh
            // add, so it doesn't end up duplicated in the store.
            if (accountExistingEventIds.has(parsedEvent.id)) {
              pendingUpserts.push(parsedEvent)
            } else {
              pendingUpserts.push(parsedEvent)
              accountExistingEventIds.add(parsedEvent.id)
            }
            eventsAdded++
          }
          progressDone++
          reportProgress({ done: progressDone })
        }

        const categoriesToAdd = newCategoryNames.map((catName) => ({
          id: createUuid(),
          name: catName,
          color: EVENT_COLORS[Math.floor(Math.random() * EVENT_COLORS.length)],
        }))
        applyEventChanges({ upserts: pendingUpserts, deleteIds: [], categories: categoriesToAdd })

        console.log(`[CalDAV] addAccount: done — ${eventsAdded} events added`)

        // The import succeeded, so the cursors captured *before* it are now a
        // truthful description of what we hold, and the next sync can go
        // incremental. Captured-before is deliberate: anything written to the
        // server during the import is simply reported again next cycle.
        const eventsSaved = await isCacheSaved('calino-storage')
        for (const { cal, hadComponentFailures } of fetchedPerCalendar) {
          // Without the events on disk, the next launch must list them again.
          if (!eventsSaved) break
          if (hadComponentFailures || calendarsWithParseFailures.has(cal.id)) {
            // The successful component reports are still useful for importing
            // events, but their combined listing is incomplete or could not be
            // fully read. Keep the server cursors unset so the next sync
            // retries the missing component/resource instead of skipping past
            // it.
            console.warn(
              `[CalDAV] addAccount: leaving cursors unset for ${cal.id}; the initial listing was incomplete.`
            )
            continue
          }
          const stored = storage.getAllCalendars().find((c) => c.url === cal.url)
          if (!stored) continue
          if (cal.syncToken) storage.updateCalendar(stored.id, { syncToken: cal.syncToken })
          if (cal.ctag) storage.updateCalendar(stored.id, { ctag: cal.ctag })
        }

        // After adding account, check if any journal entries exist and enable journaling if so
        const allEvents = useCalendarStore.getState().events
        const hasJournalEntries = allEvents.some((e) => e.type === 'journal')
        if (hasJournalEntries) {
          const { journalEnabled, updateSettings } = useSettingsStore.getState()
          if (!journalEnabled) {
            console.log('[CalDAV] Enabling journaling after addAccount (found journal entries)')
            updateSettings({ journalEnabled: true })
          }
        }

        {
          // After calendar sync, check for CardDAV support
          reportProgress({
            label: i18n.t('caldav:progress.checkingForContacts'),
            done: undefined,
            total: undefined,
          })
          try {
            const { createContactsBackend } =
              await import('@/features/carddav/client/createBackend')
            const carddavClient = await createContactsBackend(
              discoveredUrl,
              credential,
              proxyUrl ?? null,
              detectedProtocol
            )
            const addressBooks = selectedCollections(
              await carddavClient.fetchAddressBooks(),
              newAccount.collections?.books
            )
            if (addressBooks.length > 0) {
              // Only enable contacts if we actually find at least one contact
              let hasContacts = false
              for (const book of addressBooks) {
                try {
                  const contacts = await carddavClient.fetchContacts(book)
                  console.log(
                    `[CalDAV] Address book "${book.name}" has ${contacts.length} contacts`
                  )
                  if (contacts.length > 0) {
                    hasContacts = true
                    break
                  }
                } catch (err) {
                  console.warn(`[CalDAV] Failed to fetch contacts from "${book.name}":`, err)
                }
              }
              const { contactsEnabled, updateSettings } = useSettingsStore.getState()
              if (!contactsEnabled && hasContacts) {
                console.log('[CalDAV] Enabling contacts (found contacts in address books)')
                updateSettings({ contactsEnabled: true })
              }
            }
          } catch (err) {
            console.warn('[CalDAV] CardDAV check failed:', err)
          }
        }

        storage.updateAccountLastSync(newAccount.id)
        processPendingChanges()

        // Check for broken events after addAccount and notify
        const brokenEventsAfterAdd = useCalendarStore.getState().brokenEvents
        if (brokenEventsAfterAdd.length > 0) {
          showBrokenEventsNotification(brokenEventsAfterAdd.length)
        }

        // Surface any duplicate-UID data issues detected during the connect (#22)
        const duplicateIssuesAfterAdd = useCalendarStore.getState().duplicateUidIssues
        if (duplicateIssuesAfterAdd.length > 0) {
          showDuplicateUidNotification(duplicateIssuesAfterAdd.length)
        }

        setSyncState((prev) => ({
          ...prev,
          status: 'idle',
          lastSyncAt: new Date().toISOString(),
        }))
        useCalDAVSyncStore.getState().setStatus('idle')

        // Auto-discover settings calendar (per spec: check on every account add)
        try {
          const {
            getPrimaryAccountId,
            setPrimaryAccountId,
            setEtag,
            deriveCalendarHomeUrl,
            dtstampToISO,
            deserializeSettings,
            applyRemotePayload,
            resolveConflict,
            setLastSyncedAt,
          } = await import('@/lib/settingsSync')
          const existingPrimary = getPrimaryAccountId()
          if (!existingPrimary && serverCalendars.length) {
            const settingsClient = await createCalendarBackend(
              newAccount.serverUrl,
              credential,
              newAccount.proxyUrl,
              newAccount.protocol
            )
            const calHomeUrl = deriveCalendarHomeUrl(newAccount.serverUrl, serverCalendars[0].url)
            const discovered = await settingsClient.discoverSettingsCalendar(calHomeUrl)
            if (discovered) {
              setPrimaryAccountId(newAccount.id)
              const remote = await settingsClient.fetchSettingsEvent(discovered.url)
              let appliedRemote = false
              if (remote) {
                const json = settingsClient.extractSettingsFromVEVENT(remote.data)
                if (json) {
                  const parsed = deserializeSettings(json)
                  if (parsed) {
                    const dtstampIso = dtstampToISO(remote.dtstamp)
                    const winner = resolveConflict(new Date(0).toISOString(), dtstampIso)
                    if (winner === 'remote') applyRemotePayload(parsed)
                    appliedRemote = true
                  }
                }
                setEtag(remote.etag)
              }
              setLastSyncedAt(new Date().toISOString())
              // Only claim "settings applied" when we actually pulled and
              // applied a remote payload. The collection may exist on the
              // server while being empty — that's a fresh-install case,
              // and the user hasn't actually had anything synced yet.
              if (appliedRemote) {
                showToast(i18n.t('errors:sync.settingsFoundEnabledAuto'))
              } else {
                showToast(i18n.t('errors:sync.settingsCalendarFoundEnabled'))
              }
            }
          }
        } catch (err) {
          console.warn('[CalDAV] Settings auto-discovery failed:', err)
        }
      } catch (error) {
        console.error('[CalDAV] addAccount failed:', error)
        setSyncState((prev) => ({
          ...prev,
          status: 'error',
          error: error instanceof Error ? error.message : i18n.t('caldav:ui.addAccountFailed'),
        }))
        useCalDAVSyncStore.getState().setStatus('idle')
        throw error
      } finally {
        releaseCalendars?.()
        useProgressStore.getState().end(progressId)
      }
    },
    [applyEventChanges]
  )

  const removeAccount = useCallback(async (accountId: string): Promise<void> => {
    const resumePush = await suspendPush(accountId)
    // A late discovery response could otherwise restore deleted calendars.
    while (inFlightSyncs.has(accountId)) {
      await Promise.allSettled([inFlightSyncs.get(accountId)?.done])
    }
    const account = isWriter() ? storage.getAccountById(accountId) : undefined
    if (account) {
      deleteCredential(account.credentialId)
      const accountCalendars = storage.getCalendarsByAccountId(accountId)
      storage.discardCalendarChanges(new Set(accountCalendars.map((cal) => cal.id)))
      for (const cal of accountCalendars) {
        storeDeleteCalendar(cal.id)
      }
      storage.deleteCalendarsByAccountId(accountId)
      storage.deleteAccount(accountId)
      removeServerSubscriptions(accountId)

      setAccounts(storage.getAllAccounts())
      setCalendars(storage.getAllCalendars())
    }
    resumePush?.()
  }, [])

  const runSyncAccount = useCallback(
    async (accountId: string, run: AccountRun): Promise<void> => {
      const account = storage.getAccountById(accountId)
      if (!account) {
        return
      }

      setSyncState((prev) => ({ ...prev, status: 'syncing', error: null }))
      useCalDAVSyncStore.getState().setStatus('syncing')

      // Errors from individual calendars, accumulated so one collection
      // failing never silences the others.
      const syncErrors: string[] = []
      // Resources that could not be read this cycle, keyed for the dedupe set.
      const unreadableThisSync: string[] = []

      let signIn: string | undefined
      let refusalsBefore = 0
      const wasRefused = (): boolean =>
        signIn !== undefined && rejectionCount(signIn) > refusalsBefore
      // An automatic sync stops asking once its sign-in is refused. It keeps
      // what it already received. A manual sync always runs to the end.
      // Remembered from the moment it stops: a manual request that joins later
      // cannot bring back the work that was skipped and needs its own sync.
      let stopped = false
      const mustStop = (): boolean => {
        stopped ||= !run.manual && wasRefused()
        return stopped
      }
      // False when a failure below was survived rather than reported.
      let complete = true

      let collision = false
      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) {
          throw new Error('Credentials not found')
        }
        signIn = signInKey(account.serverUrl, credential, account.proxyUrl)
        refusalsBefore = rejectionCount(signIn)

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        if (account.protocol === 'jmap' && account.calendarUserAddress === undefined) {
          await rememberCalendarUser(client, accountId)
        }
        const accountCalendars = selectedCollections(
          storage.getCalendarsByAccountId(accountId),
          account.collections?.calendars
        )
        let calendarsToSync = accountCalendars

        // Change cursors as the server reports them *right now*, keyed by
        // local calendar id. Deliberately not written to storage here: a token
        // is only truthful once the changes it excludes have actually been
        // reconciled, so each calendar persists its own after a successful
        // pass (see `commitCursors` below).
        const freshCursors = new Map<string, { ctag: string | null; syncToken: string | null }>()

        // Re-discover collections on every sync. This migrates capabilities
        // saved by older versions and picks up calendars created elsewhere.
        let releaseCalendars: (() => void) | undefined
        try {
          const serverCalendars = selectedCollections(
            await client.fetchCalendars(),
            account.collections?.calendars
          )

          releaseCalendars = reserveCalendars(serverCalendars, account.protocol, accountId)

          // A PROPFIND that comes back empty almost always means a transient
          // failure, an auth/scope hiccup, or a misbehaving server response —
          // not "the user deleted every calendar." Treating it as authoritative
          // would wipe out every local calendar and all of their events in one
          // sync. Bail out of reconciliation for this cycle instead; it will be
          // retried on the next sync.
          if (serverCalendars.length === 0 && accountCalendars.length > 0) {
            throw new Error(
              'Server returned zero calendars; refusing to treat this as an authoritative listing'
            )
          }

          // Collections the server holds as external-feed subscriptions are
          // invisible to fetchCalendars; mirror them as webcal subscriptions.
          // A failed listing must neither fail the sync nor delete anything.
          if (client.fetchSubscribedCollections && !mustStop()) {
            let found: ServerSubscription[] | null = null
            try {
              found = await client.fetchSubscribedCollections()
            } catch (error) {
              console.warn('[CalDAV] Could not list subscribed collections:', error)
            }
            reconcileServerSubscriptions(accountId, found, account.proxyUrl)
          }

          // Who shares each calendar, offered as attendees. A failed listing
          // leaves the owners already known untouched.
          let owners: Map<string, { email: string; name?: string }> | null = null
          if (client.fetchCalendarOwners && !mustStop()) {
            try {
              owners = new Map(
                (await client.fetchCalendarOwners()).map((owner) => [
                  davUrlKey(owner.calendarUrl),
                  { email: owner.address.toLowerCase(), name: owner.displayName },
                ])
              )
            } catch (error) {
              console.warn('[CalDAV] Could not list calendar owners:', error)
            }
          }
          const ownerOf = (url: string): { owner?: { email: string; name?: string } } =>
            owners ? { owner: owners.get(davUrlKey(url)) } : {}

          const storedByUrl = new Map(accountCalendars.map((calendar) => [calendar.url, calendar]))
          const byUrl = new Map(serverCalendars.map((calendar) => [calendar.url, calendar]))
          // Use today's capabilities for task recovery, but keep the last *committed*
          // cursors. Otherwise discovery can cause a second full listing next sync.
          const discoveredCalendars = accountCalendars.flatMap<CalDAVCalendar>((calendar) => {
            const fresh = byUrl.get(calendar.url)
            if (!fresh) return []
            return [{ ...calendar, supportedComponents: fresh.supportedComponents }]
          })
          const caldavDebugMode = useSettingsStore.getState().caldavDebugMode

          // A collection deleted by another CalDAV client must not remain in
          // the sidebar or be fetched during this sync.
          for (const storedCalendar of accountCalendars) {
            if (!byUrl.has(storedCalendar.url)) {
              storage.deleteCalendar(storedCalendar.id)
              storeDeleteCalendar(storedCalendar.id)
            }
          }

          for (const serverCalendar of serverCalendars) {
            const storedCalendar = storedByUrl.get(serverCalendar.url)
            if (storedCalendar) {
              // Collection metadata is server-authoritative. Keep UI-owned
              // visibility and default-calendar preferences intact. Color is
              // applied only when the server's value has moved since we last
              // saw it, so a color chosen here survives a server that rejects
              // or never stores calendar-color, while a later change made by
              // another client still arrives.
              const serverColorChanged = serverCalendar.color !== storedCalendar.serverColor
              const updates = {
                name: serverCalendar.name,
                ...(serverColorChanged ? { color: serverCalendar.color } : {}),
                supportedComponents: serverCalendar.supportedComponents,
                readOnly: serverCalendar.readOnly,
                isSubscribed: serverCalendar.isSubscribed,
                calendarOrder: serverCalendar.calendarOrder,
              }
              storage.updateCalendar(storedCalendar.id, {
                ...updates,
                serverColor: serverCalendar.color,
                ...ownerOf(serverCalendar.url),
              })
              storeUpdateCalendar(storedCalendar.id, updates)
              freshCursors.set(storedCalendar.id, {
                ctag: serverCalendar.ctag,
                syncToken: serverCalendar.syncToken,
              })
              continue
            }

            // A collection we have never listed: store it cursor-less so the
            // first pass below is a full fetch. Persisting the server's token
            // here would make this sync's own skip check believe we are
            // already up to date with a calendar we hold nothing from.
            const newCalendar = {
              ...serverCalendar,
              ...ownerOf(serverCalendar.url),
              accountId,
              ctag: null,
              syncToken: null,
            }
            storage.saveCalendar(newCalendar)
            discoveredCalendars.push(newCalendar)
            freshCursors.set(serverCalendar.id, {
              ctag: serverCalendar.ctag,
              syncToken: serverCalendar.syncToken,
            })

            const isSettingsCalendar =
              serverCalendar.name === 'Calino Settings' ||
              serverCalendar.url?.includes('calino-settings')
            if (!isSettingsCalendar || caldavDebugMode) {
              storeAddCalendar({
                id: serverCalendar.id,
                name: serverCalendar.name,
                color: serverCalendar.color,
                isVisible: serverCalendar.isVisible,
                isDefault: serverCalendar.isDefault,
                accountId,
                showTasksInViews: true,
                supportedComponents: serverCalendar.supportedComponents,
                readOnly: serverCalendar.readOnly,
              })
            }
          }

          calendarsToSync = discoveredCalendars
          setCalendars(storage.getAllCalendars())
        } catch (error) {
          if (error instanceof IncompleteCalendarDiscovery) throw error
          complete = false
          console.warn('[CalDAV] Could not refresh calendar collections:', error)
        } finally {
          releaseCalendars?.()
        }
        if (mustStop()) throw new Error(SIGN_IN_REJECTED)

        // Defer CalDAV principal metadata until discovery rules out a collision.
        if (account.protocol !== 'jmap' && account.calendarUserAddress === undefined) {
          await rememberCalendarUser(client, accountId)
        }

        const start = '1970-01-01T00:00:00.000Z'
        const end = addDays(new Date(), 365).toISOString()

        // Read fresh state at call time to avoid stale closures
        const state = useCalendarStore.getState()
        const currentEvents = state.events
        const currentCategories = state.categories

        // Re-derive duplicate-UID issues from scratch each sync (#22). A
        // collision is only visible in a complete listing, so issues belonging
        // to calendars this pass does not fully re-list are restored
        // afterwards rather than silently dropped.
        const issuesBeforeSync = useCalendarStore.getState().duplicateUidIssues
        useCalendarStore.getState().clearDuplicateUidIssues()
        const fullyListedCalendarIds = new Set<string>()

        /**
         * Persist a calendar's change cursors. Called only after that
         * calendar's changes have been fully applied — a token committed any
         * earlier moves the cursor past changes we never stored, and the
         * server will never mention them again. "Stored" means on disk: if the
         * cache write failed, a reload would bring back the older events.
         */
        const commitCursors = async (
          calendarId: string,
          syncToken: string | null,
          ctag: string | null,
          recoverTasks = false
        ): Promise<void> => {
          if (!(await isCacheSaved('calino-storage'))) return
          if (recoverTasks) storage.updateCalendar(calendarId, { taskStatusVersion: 1 })
          if (syncToken) storage.updateCalendar(calendarId, { syncToken })
          if (ctag) storage.updateCalendar(calendarId, { ctag })
        }

        for (const cal of calendarsToSync) {
          if (mustStop()) break
          try {
            const fresh = freshCursors.get(cal.id) ?? { ctag: null, syncToken: null }
            // Earlier clients discarded cancelled masters even after advancing the cursor.
            const recoverTasks =
              !cal.taskStatusVersion &&
              (!cal.supportedComponents?.length || cal.supportedComponents.includes('VTODO'))
            const storedToken = recoverTasks ? null : (cal.syncToken ?? null)

            // ctag is a change hint, not a tombstone authority — and it is
            // only trusted to mean "skip" when we also hold a sync token, i.e.
            // when some earlier pass reconciled cleanly and left a cursor. A
            // missing or invalidated token always re-syncs.
            if (storedToken && cal.ctag && fresh.ctag && cal.ctag === fresh.ctag) {
              // Logged, because "skipped" and "silently did nothing" are
              // otherwise indistinguishable from the console — the whole
              // point of this branch is that it emits no network traffic.
              console.log(`[CalDAV] ${calendarLabel(cal)}: skipped, ctag unchanged`)
              continue
            }

            // `null` = no usable cursor, run the full-listing path below.
            let changes: SyncCollectionChange[] | null = null
            let nextToken: string | null = fresh.syncToken

            if (storedToken) {
              const report = await client.syncCollection(cal.url, storedToken)
              // The client reports a refused request as an unusable cursor.
              if (mustStop()) throw new Error(SIGN_IN_REJECTED)
              if (report.tokenInvalidated) {
                // RFC 6578 §3.2 — the cursor is dead. Fall back to a full
                // listing and re-establish a token from this cycle's PROPFIND.
                console.warn(
                  `[CalDAV] Sync token rejected for calendar ${cal.name || cal.id}; falling back to a full sync.`
                )
              } else {
                changes = report.changes
                // A server that returns no new token leaves us on the old one:
                // the same changes get replayed next cycle, which is harmless.
                nextToken = report.newSyncToken ?? storedToken
              }
            }

            // Hrefs whose local components this pass is allowed to delete.
            // In incremental mode that is exactly the resources the server
            // named; in full mode the whole collection is authoritative.
            const touchedHrefs: Set<string> | null = changes ? new Set<string>() : null
            const removedHrefs = new Set<string>()
            let fetchedEvents: { url: string; data: string; etag?: string }[]
            let hadComponentFailures = false

            if (changes) {
              for (const change of changes) {
                touchedHrefs?.add(hrefKey(change.href))
                if (change.status === 'removed') removedHrefs.add(hrefKey(change.href))
              }

              // Resource-level GETs, not the time-windowed query: a changed
              // resource can sit far outside the sync window, or have changed
              // in a way that never moves DTSTART. A failure here throws and
              // is caught below, which leaves the old token in place.
              //
              // Bounded fan-out: a first delta can name hundreds of
              // resources. Results come back in REPORT order regardless of
              // which GET finished first, so everything downstream — parsing,
              // duplicate resolution, store writes — stays deterministic and
              // serial.
              const changed = changes.filter((change) => change.status === 'changed')
              console.log(
                `[CalDAV] ${calendarLabel(cal)}: incremental sync, ${changed.length} changed, ${
                  changes.length - changed.length
                } removed`
              )
              const fetched = await mapWithConcurrency(
                changed,
                CALDAV_FETCH_CONCURRENCY,
                async (change) => {
                  if (mustStop()) throw new Error(SIGN_IN_REJECTED)
                  const resource = await client.fetchResourceByHref(change.href)
                  if (!resource) return { change, resource: null }
                  return {
                    change,
                    resource: { ...resource, etag: resource.etag ?? change.etag ?? undefined },
                  }
                }
              )

              fetchedEvents = []
              for (const { change, resource } of fetched) {
                if (!resource) {
                  // Deleted between the REPORT and the GET — a tombstone, not
                  // a failure.
                  removedHrefs.add(hrefKey(change.href))
                  continue
                }
                fetchedEvents.push(resource)
              }

              if (changes.length === 0) {
                // Nothing changed server-side; the cursor still advances.
                await commitCursors(cal.id, nextToken, fresh.ctag)
                continue
              }
            } else {
              console.log(
                `[CalDAV] ${calendarLabel(cal)}: full listing${
                  storedToken ? ' (sync token unusable)' : ' (no stored sync token)'
                }`
              )
              const fetched = unwrapFetchEvents(await client.fetchEvents(cal.url, start, end, true))
              fetchedEvents = fetched.objects
              hadComponentFailures = fetched.hadComponentFailures
              if (!hadComponentFailures) {
                fullyListedCalendarIds.add(cal.id)
              }
            }

            // Get events that belong to this calendar, indexed by id for O(1) lookup
            const calendarEvents = currentEvents.filter((e) => e.calendarId === cal.id)
            const calendarEventsById = new Map(calendarEvents.map((e) => [e.id, e]))
            const serverEventIds = new Set<string>()
            const newCategoryNames: string[] = []
            const pendingUpserts: CalendarEvent[] = []
            const pendingDeleteIds: string[] = []

            const {
              items: parsedWithHref,
              hadParseFailures,
              failedHrefs,
            } = await collectParsedWithHref(fetchedEvents, cal.id)
            for (const href of failedHrefs) unreadableThisSync.push(`${cal.id}|${hrefKey(href)}`)

            // Snapshot pending local changes after the network fetch, as late as
            // possible before reconciliation. They must win over remote state.
            const pendingLocalChangeIds = pendingGuardedEventIds(
              storage.getPendingChanges(),
              // Include incoming siblings too: an exception removed locally
              // no longer exists in the store, but must not be re-imported.
              [...calendarEvents, ...parsedWithHref.map(({ event }) => event)]
            )
            // Also skip events whose server DELETE is in flight right now: on the
            // happy path no pending-change tombstone is written, so without this a
            // sync racing the delete would re-add the event.
            for (const id of inFlightDeletes) pendingLocalChangeIds.add(id)
            // Nor is a draft that was never sent missing because it was deleted.
            for (const id of protectedDraftIds()) pendingLocalChangeIds.add(id)

            // Detect independent events illegally sharing a UID across resources.
            // Keep one deterministically; record the rest as data issues (#22).
            const { issues, skip } = detectUidCollisions(parsedWithHref)
            for (const issue of issues) {
              useCalendarStore.getState().addDuplicateUidIssue(issue)
            }

            for (const item of parsedWithHref) {
              const parsedEvent = keepStoredOverrideId(item.event, calendarEventsById)

              // Skip collision "losers" so they don't overwrite the kept event.
              if (skip.has(item)) {
                continue
              }

              // Do not overwrite a local change waiting to be pushed.
              if (pendingLocalChangeIds.has(parsedEvent.id)) {
                serverEventIds.add(parsedEvent.id)
                continue
              }

              serverEventIds.add(parsedEvent.id)

              // Collect category names for auto-creation
              // Bug 31 fix: do not filter categories by UUID pattern.
              // Let users see all categories from their CalDAV server.
              if (parsedEvent.categories) {
                for (const catName of parsedEvent.categories) {
                  const existingCat = currentCategories.find((c) => c.name === catName)
                  if (!existingCat && !newCategoryNames.includes(catName)) {
                    newCategoryNames.push(catName)
                  }
                }
              }

              const existingEvent = calendarEventsById.get(parsedEvent.id) ?? null

              if (existingEvent) {
                const serverSeq = parsedEvent.sequence ?? 0
                const localSeq = existingEvent.sequence ?? 0

                let shouldUpdate = false
                const isConflict = serverSeq !== localSeq

                if (serverSeq > localSeq) {
                  shouldUpdate = conflictResolution === 'server-wins'
                } else if (localSeq > serverSeq) {
                  shouldUpdate = conflictResolution === 'local-wins'
                } else {
                  // Same sequence - no real conflict, safe to sync from server
                  shouldUpdate = true
                }

                // Bug 22 fix: for 'ask' mode, never auto-update on conflicts.
                // Store conflict info for UI display.
                if (isConflict && conflictResolution === 'ask') {
                  const conflict: ConflictInfo = {
                    eventId: parsedEvent.id,
                    localVersion: existingEvent,
                    serverVersion: parsedEvent,
                    resolution: 'ask',
                  }
                  setSyncState((prev) => ({
                    ...prev,
                    conflicts: [...prev.conflicts, conflict],
                  }))
                  console.log(
                    `[CalDAV] Conflict detected for event ${parsedEvent.id} (local seq ${localSeq} vs server seq ${serverSeq}). Awaiting user resolution.`
                  )
                  continue
                }

                if (shouldUpdate) {
                  pendingUpserts.push(parsedEvent)
                }
              } else {
                pendingUpserts.push(parsedEvent)
              }
            }

            // The complete collection listing makes absence an authoritative
            // remote deletion. Never remove a local change waiting to be pushed.
            //
            // A resource that failed to parse has a UID we do not know, so a
            // local event stored at that href may well still exist remotely:
            // those are left alone. That is a per-resource doubt, though — it
            // says nothing about events stored elsewhere, which are still
            // reconciled normally, so one odd event written by another client
            // costs only itself (#228). An event with no recorded href cannot
            // be ruled out of the unreadable set, so it is spared while
            // anything is unreadable.
            //
            // In incremental mode the listing is deliberately partial, so
            // absence is only authoritative for the resources the server
            // actually named this cycle: a tombstoned resource (nothing came
            // back for it) and a changed resource that no longer contains a
            // component it used to — a deleted recurrence override, say.
            // Every other local event is simply not covered by this REPORT.
            //
            // A failed component REPORT is different: the listing itself is
            // incomplete, so nothing in it can be trusted as evidence of absence.
            if (!hadComponentFailures) {
              const unreadableHrefs = new Set(failedHrefs.map(hrefKey))
              const deletionCandidates = (
                touchedHrefs
                  ? calendarEvents.filter(
                      (e) => e.resourceHref && touchedHrefs.has(hrefKey(e.resourceHref))
                    )
                  : calendarEvents
              ).filter((e) =>
                e.resourceHref ? !unreadableHrefs.has(hrefKey(e.resourceHref)) : !hadParseFailures
              )
              for (const localEvent of deletionCandidates) {
                if (
                  !serverEventIds.has(localEvent.id) &&
                  !pendingLocalChangeIds.has(localEvent.id)
                ) {
                  pendingDeleteIds.push(localEvent.id)
                  // Drop the cached original too, but only when the resource
                  // itself is gone: a resource that merely lost one component
                  // still has authoritative bytes worth keeping.
                  if (
                    localEvent.resourceHref &&
                    removedHrefs.has(hrefKey(localEvent.resourceHref))
                  ) {
                    await deleteRawIcs(localEvent.resourceHref).catch(() => {})
                  }
                }
              }
            }
            if (hadComponentFailures) complete = false
            if (hadParseFailures || hadComponentFailures) {
              // The cursors stay where they are: advancing them would retire
              // the server's only mention of a resource we could not read. A
              // body that failed to parse, or a component REPORT that threw,
              // is retried next cycle. Holding them is safe for the deletions
              // applied above — they are idempotent, so the next cycle simply
              // finds nothing left to remove.
              console.warn(
                `[CalDAV] Calendar ${cal.id} not fully reconciled this cycle: ${
                  hadComponentFailures
                    ? 'one or more component queries failed, so remote deletions were skipped.'
                    : `${failedHrefs.length} resource(s) failed to parse and were left as they are.`
                }`
              )
            }

            const categoriesToAdd = newCategoryNames.map((catName) => ({
              id: createUuid(),
              name: catName,
              color: EVENT_COLORS[Math.floor(Math.random() * EVENT_COLORS.length)],
            }))
            applyEventChanges({
              upserts: pendingUpserts,
              deleteIds: pendingDeleteIds,
              categories: categoriesToAdd,
            })
            if (!hadParseFailures && !hadComponentFailures) {
              await commitCursors(cal.id, nextToken, fresh.ctag, recoverTasks)
            }
          } catch (err) {
            // One calendar failing must not stop the rest from syncing: log,
            // accumulate, and let the account sync finish — the pending queue
            // still drains (see the finally below).
            console.warn(`[CalDAV] Sync failed for calendar ${cal.id}:`, err)
            syncErrors.push(
              `calendar ${cal.name || cal.id}: ${err instanceof Error ? err.message : String(err)}`
            )
          }
        }
        // A refused component query alone is survived above. Report it, so the
        // automatic sync does not look successful.
        if (mustStop() && syncErrors.length === 0) syncErrors.push(SIGN_IN_REJECTED)

        // Collisions can only be seen in a complete listing. Calendars that
        // ran incrementally (or were skipped on an unchanged ctag) keep the
        // issues the last full listing found, instead of appearing clean.
        for (const issue of issuesBeforeSync) {
          if (!fullyListedCalendarIds.has(issue.calendarId)) {
            useCalendarStore.getState().addDuplicateUidIssue(issue)
          }
        }

        storage.updateAccountLastSync(accountId)

        // Check for broken events after sync and notify
        const brokenEventsAfterSync = useCalendarStore.getState().brokenEvents
        if (brokenEventsAfterSync.length > 0 && run.manual) {
          showBrokenEventsNotification(brokenEventsAfterSync.length)
        }

        // Surface any duplicate-UID data issues detected during the sync (#22)
        const duplicateIssuesAfterSync = useCalendarStore.getState().duplicateUidIssues
        if (duplicateIssuesAfterSync.length > 0 && run.manual) {
          showDuplicateUidNotification(duplicateIssuesAfterSync.length)
        }

        // Unreadable resources are left as they are (#228); say so once per
        // resource rather than leaving only a console warning.
        const newlyUnreadable = unreadableThisSync.filter((key) => !reportedUnreadable.has(key))
        if (newlyUnreadable.length > 0) {
          for (const key of newlyUnreadable) reportedUnreadable.add(key)
          showUnreadableResourcesNotification(newlyUnreadable.length)
        }

        // After sync, check if any journal entries exist and enable journaling if so
        const allEvents = useCalendarStore.getState().events
        const hasJournalEntries = allEvents.some((e) => e.type === 'journal')
        console.log('[CalDAV] Journal check after sync:', {
          totalEvents: allEvents.length,
          journalEntries: allEvents.filter((e) => e.type === 'journal').length,
          hasJournalEntries,
        })
        if (hasJournalEntries) {
          const { journalEnabled, updateSettings } = useSettingsStore.getState()
          console.log('[CalDAV] Journal enabled status:', journalEnabled)
          if (!journalEnabled) {
            console.log('[CalDAV] Enabling journaling...')
            updateSettings({ journalEnabled: true })
          }
        }

        setSyncState((prev) => ({
          ...prev,
          status: 'idle',
          lastSyncAt: new Date().toISOString(),
        }))
        useCalDAVSyncStore.getState().setStatus('idle')

        // Pull CalDAV settings after calendar sync completes
        try {
          const {
            getPrimaryAccountId,
            deriveCalendarHomeUrl,
            dtstampToISO,
            deserializeSettings,
            applyRemotePayload,
            resolveConflict,
            setEtag,
            setLastSyncedAt,
            getLastSyncedAt,
          } = await import('@/lib/settingsSync')
          if (getPrimaryAccountId() === accountId && !mustStop()) {
            const cal = accountCalendars[0]
            if (cal) {
              const calHomeUrl = deriveCalendarHomeUrl(account.serverUrl, cal.url)
              const settingsClient = await createCalendarBackend(
                account.serverUrl,
                credential,
                account.proxyUrl,
                account.protocol
              )
              const discovered = await settingsClient.discoverSettingsCalendar(calHomeUrl)
              if (discovered) {
                const remote = await settingsClient.fetchSettingsEvent(discovered.url)
                if (remote) {
                  const json = settingsClient.extractSettingsFromVEVENT(remote.data)
                  if (json) {
                    const parsed = deserializeSettings(json)
                    if (parsed) {
                      const dtstampIso = dtstampToISO(remote.dtstamp)
                      const localSyncedAt = getLastSyncedAt()
                      const winner = resolveConflict(
                        localSyncedAt || '1970-01-01T00:00:00Z',
                        dtstampIso
                      )
                      if (winner === 'remote') applyRemotePayload(parsed)
                      setLastSyncedAt(new Date().toISOString())
                    }
                  }
                  setEtag(remote.etag)
                }
              }
            }
          }
        } catch (err) {
          console.warn('[CalDAV] Settings pull after sync failed:', err)
        }
      } catch (error) {
        collision = error instanceof CalendarAccountCollision
        setSyncState((prev) => ({
          ...prev,
          status: 'error',
          error: error instanceof Error ? error.message : i18n.t('caldav:ui.syncFailed'),
        }))
        useCalDAVSyncStore.getState().setStatus('idle')
        if (mustStop()) {
          throw new AutoSyncStopped(error instanceof Error ? error.message : String(error))
        }
        throw error
      } finally {
        // Only an explicit caller can request replay. A stopped poll skipped
        // work, so even a late join must wait for a fresh manual run.
        run.fetchOnly = !run.manual || stopped
        if (!run.fetchOnly && !collision) await processPendingChanges()
      }

      if (stopped && syncErrors.length === 0) syncErrors.push(SIGN_IN_REJECTED)
      if (syncErrors.length > 0) {
        const message = `Sync finished with errors: ${syncErrors.join('; ')}`
        throw stopped ? new AutoSyncStopped(message) : new Error(message)
      }
      if (!signIn || !run.manual) return
      // Only a manual sync that worked proves that the sign-in is usable again.
      if (complete && !wasRefused()) clearRejection(signIn)
      // What did arrive is kept, but this must not look like a recovery.
      else if (isRejected(signIn)) throw new Error(STILL_PAUSED)
    },
    [conflictResolution, applyEventChanges, processPendingChanges]
  )

  const syncAccount = useCallback(
    (accountId: string, manual = true): Promise<void> => {
      const start = (): Promise<void> => {
        if (!hasSyncAccess()) return Promise.reject(new Error('Calendar sync cancelled'))
        const existing = inFlightSyncs.get(accountId)
        if (existing) {
          if (!manual) return existing.done
          existing.manual = true
          return existing.done.then(
            () => (existing.fetchOnly ? start() : undefined),
            (error: unknown) => {
              if (existing.fetchOnly) return start()
              throw error
            }
          )
        }
        const run: AccountRun = { manual, fetchOnly: false, done: Promise.resolve() }
        run.done = trackTabWork(runSyncAccount(accountId, run)).finally(() => {
          inFlightSyncs.delete(accountId)
        })
        inFlightSyncs.set(accountId, run)
        return run.done
      }
      return start()
    },
    [runSyncAccount]
  )

  /** Probe an existing account's stored credentials. Read-only — persists nothing. */
  const testAccount = useCallback(async (accountId: string): Promise<ProbeResult> => {
    const account = storage.getAccountById(accountId)
    if (!account) {
      return { ok: false, protocol: 'caldav', error: i18n.t('caldav:ui.accountNotFound') }
    }
    const credential = await getCredentialById(account.credentialId)
    if (!credential) {
      return {
        ok: false,
        protocol: account.protocol ?? 'caldav',
        error: i18n.t('caldav:ui.credentialsNotFound'),
      }
    }
    return probeConnection(
      account.serverUrl,
      account.username,
      credential.password,
      account.proxyUrl,
      undefined,
      credential.customHeaders,
      { protocol: account.protocol ?? 'caldav' }
    )
  }, [])

  const updateAccount = useCallback(
    async (
      accountId: string,
      updates: {
        collections?: CollectionSelection
        name: string
        serverUrl: string
        username: string
        password?: string
        proxyUrl?: string | null
        customHeaders?: Record<string, string>
      }
    ): Promise<void> => {
      // Editing an account can be the longest wait in the app: a server probe
      // followed, when the principal changed, by a full calendar re-fetch and
      // event sync. Narrate the stages so it doesn't read as a hang.
      let resumePush: (() => void) | undefined
      return withProgress(i18n.t('caldav:progress.checkingConnection'), async (reportProgress) => {
        const account = storage.getAccountById(accountId)
        if (!account) {
          return
        }
        const credential = await getCredentialById(account.credentialId)
        if (!credential) {
          throw new Error('Credentials not found')
        }

        // A blank password means "keep the current one".
        const effectivePassword = updates.password || credential.password
        const effectiveHeaders = updates.customHeaders ?? credential.customHeaders ?? {}
        const proxyUrl = updates.proxyUrl ?? null

        const expanded = expandProviderUrl(updates.serverUrl, updates.username)
        const effectiveUrl = expanded || updates.serverUrl

        // Probe before touching storage: a failed edit must leave the account
        // exactly as it was, not half-written with credentials that don't work.
        const probe = await probeConnection(
          effectiveUrl,
          updates.username,
          effectivePassword,
          proxyUrl,
          updates.serverUrl,
          effectiveHeaders,
          { protocol: account.protocol ?? 'caldav' }
        )
        if (!probe.ok) {
          throw new CalDAVConnectionError(
            probe.error ?? i18n.t('errors:account.couldNotConnect'),
            probe.hint,
            probe.code
          )
        }
        const resolvedUrl = probe.resolvedUrl ?? effectiveUrl
        reportProgress({ label: i18n.t('caldav:progress.savingAccount') })

        // Only a different principal invalidates the calendars stored for this
        // account — a rename or password rotation leaves their URLs valid.
        const principalChanged =
          resolvedUrl !== account.serverUrl || updates.username !== account.username

        const collections =
          updates.collections ?? (principalChanged ? undefined : account.collections)
        const contacts = useContactStore.getState()
        const disabled = !collections?.calendars
          ? []
          : storage
              .getCalendarsByAccountId(accountId)
              .filter((cal) => collections?.calendars && !collections.calendars.includes(cal.url))
        const disabledBooks = !collections?.books
          ? []
          : contacts.addressBooks.filter(
              (book) =>
                book.accountId === accountId &&
                collections?.books &&
                !collections.books.includes(book.url)
            )
        const ensureIdle = (): void => {
          if (
            updates.collections &&
            (inFlightSyncs.has(accountId) ||
              contactSyncs.has(accountId) ||
              storage
                .getPendingChanges()
                .some((change) =>
                  disabled.some(
                    (cal) =>
                      cal.id === change.calendarId ||
                      (change.type === 'move' && change.data?.includes(cal.id))
                  )
                ) ||
              useContactStore
                .getState()
                .pendingChanges.some((change) =>
                  disabledBooks.some((book) => book.id === change.addressBookId)
                ) ||
              useCalendarStore
                .getState()
                .events.some(
                  (e) =>
                    disabled.some((cal) => cal.id === e.calendarId) &&
                    (e.syncStatus === 'pending' || e.syncStatus === 'failed')
                ))
          )
            throw new Error(i18n.t('calendar:collections.busy'))
        }
        const discoverPrincipalCalendars = async () => {
          const freshCredential = {
            ...credential,
            serverUrl: resolvedUrl,
            username: updates.username,
            password: effectivePassword,
            customHeaders: effectiveHeaders,
          }
          reportProgress({ label: i18n.t('caldav:progress.lookingForCalendars') })
          const client = await createCalendarBackend(
            resolvedUrl,
            freshCredential,
            proxyUrl,
            account.protocol
          )
          return selectedCollections(await client.fetchCalendars(), updates.collections?.calendars)
        }

        // Check the proposed principal before replacing credentials or
        // removing any disabled collections. JMAP keeps its existing order.
        const checkedCalendars =
          principalChanged && account.protocol !== 'jmap'
            ? await discoverPrincipalCalendars()
            : undefined
        ensureIdle()
        resumePush = await suspendPush(accountId)
        if (resumePush) {
          const current = storage.getAccountById(accountId)
          if (
            !hasSyncAccess() ||
            current?.credentialId !== account.credentialId ||
            current.serverUrl !== account.serverUrl ||
            current.username !== account.username ||
            current.proxyUrl !== account.proxyUrl
          )
            throw new Error(i18n.t('calendar:collections.busy'))
          ensureIdle()
        }
        const releaseCalendars =
          checkedCalendars && reserveCalendars(checkedCalendars, account.protocol, accountId)
        try {
          await updateCredential(account.credentialId, {
            serverUrl: resolvedUrl,
            username: updates.username,
            // updateCredential re-encrypts only when this is truthy, so a blank
            // password leaves the stored one untouched.
            password: updates.password || undefined,
            customHeaders: effectiveHeaders,
          })
        } finally {
          // Reconciliation below is synchronous for the preflighted listing.
          releaseCalendars?.()
        }
        ensureIdle()
        storage.updateAccount(accountId, {
          collections,
          name: updates.name,
          serverUrl: resolvedUrl,
          username: updates.username,
          proxyUrl,
          ...(updates.serverUrl !== account.serverUrl || updates.username !== account.username
            ? { provisionedServerUrl: undefined }
            : {}),
          // A different principal is a different user: forget the old one's
          // address so the sync below asks again.
          ...(principalChanged
            ? { calendarUserAddress: undefined, principalDisplayName: undefined }
            : {}),
        })

        // Local cache removal only. Do not send DAV DELETE or keep stale cursors.
        for (const cal of disabled) {
          storage.deleteCalendar(cal.id)
          storeDeleteCalendar(cal.id)
        }
        for (const book of disabledBooks) contacts.deleteAddressBook(book.id)
        if (principalChanged) {
          const serverCalendars = checkedCalendars ?? (await discoverPrincipalCalendars())
          const storedCalendars = storage.getCalendarsByAccountId(accountId)
          const serverUrls = new Set(serverCalendars.map((c) => c.url))
          const storedUrls = new Set(storedCalendars.map((c) => c.url))

          // Drop calendars the new principal doesn't have, so they don't linger
          // in the sidebar pointing at the old account's URLs.
          for (const cal of storedCalendars) {
            if (!serverUrls.has(cal.url)) {
              storage.deleteCalendar(cal.id)
              storeDeleteCalendar(cal.id)
            }
          }

          // Add only genuinely new calendars. Survivors are left alone so their
          // local color, visibility, and default flag are preserved.
          const caldavDebugMode = useSettingsStore.getState().caldavDebugMode
          for (const cal of serverCalendars) {
            if (storedUrls.has(cal.url)) {
              continue
            }
            // Cursor-less, so the sync below lists it in full.
            storage.saveCalendar({ ...cal, accountId, ctag: null, syncToken: null })
            const isSettingsCal =
              cal.name === 'Calino Settings' || cal.url?.includes('calino-settings')
            if (!isSettingsCal || caldavDebugMode) {
              storeAddCalendar({
                id: cal.id,
                name: cal.name,
                color: cal.color,
                isVisible: cal.isVisible,
                isDefault: cal.isDefault,
                accountId,
                showTasksInViews: true,
                supportedComponents: cal.supportedComponents,
                readOnly: cal.readOnly,
              })
            }
          }
        }

        reportProgress({ label: i18n.t('caldav:progress.syncingEvents') })
        await syncAccount(accountId)

        setAccounts(storage.getAllAccounts())
        setCalendars(storage.getAllCalendars())
      }).finally(() => resumePush?.())
    },
    [syncAccount, storeAddCalendar, storeDeleteCalendar]
  )

  // Auto-connect to preconfigured accounts when unlocked
  const isUnlocked = useConfigStore((state) => state.isUnlocked)
  const hasPreconfiguredAccounts = useConfigStore((state) => state.hasPreconfiguredAccounts)

  const applyAccounts = useCallback(
    async (retry?: ReadonlySet<number>) => {
      const failures = new Map<number, unknown>()
      const { config, isUnlocked, getDecryptedCredentials } = useConfigStore.getState()
      if (!config || !isUnlocked) return failures
      const decrypted = getDecryptedCredentials()

      // Run sequentially to avoid localStorage race conditions in saveCredentials
      let connected = 0
      for (let i = 0; i < decrypted.length; i++) {
        if (retry && !retry.has(i)) continue
        const credential = decrypted[i]
        const accountName = config.accounts[i]?.name ?? credential.username
        const headers = credential.customHeaders ?? {}
        const provision = resolveProvisioningProxy({
          proxyUrl: credential.proxyUrl,
          customHeaders: headers,
          native: Capacitor.isNativePlatform() || isHeadless(),
        })
        if (provision.ignoredBecause) {
          console.warn(`[CalDAV] ${accountName}: proxyUrl ignored (${provision.ignoredBecause})`)
        }
        const provisionProxy = provision.proxyUrl

        try {
          const accounts = storage.getAllAccounts()
          const managed = accounts.find(
            (account) =>
              account.provisionedServerUrl === credential.url &&
              account.username === credential.username
          )
          if (managed) {
            const current = await getCredentialById(managed.credentialId)
            const oldHeaders = current?.customHeaders ?? {}
            const headersChanged =
              Object.keys(headers).length !== Object.keys(oldHeaders).length ||
              Object.entries(headers).some(([name, value]) => oldHeaders[name] !== value)
            // A configured proxy is authoritative when it applies. Omitting
            // proxyUrl from the config cannot express "clear it", so an
            // existing account keeps its proxy until the config sets another.
            const proxyChanged = Boolean(provisionProxy) && provisionProxy !== managed.proxyUrl
            if (
              current?.password !== credential.password ||
              headersChanged ||
              proxyChanged ||
              managed.name !== accountName
            ) {
              await updateAccount(managed.id, {
                name: accountName,
                serverUrl: managed.serverUrl,
                username: managed.username,
                password: credential.password,
                proxyUrl: provisionProxy ?? managed.proxyUrl,
                customHeaders: headers,
              })
            }
            continue
          }
          if (
            accounts.some(
              (account) =>
                account.serverUrl === credential.url && account.username === credential.username
            )
          )
            continue

          await addAccount(
            credential.url,
            credential.username,
            credential.password,
            accountName,
            provisionProxy,
            credential.customHeaders,
            { provisioned: true }
          )
          if (storage.getAllAccounts().length > accounts.length) connected++
        } catch (err) {
          failures.set(i, err)
          console.error(`[CalDAV] Failed to apply preconfigured account ${accountName}:`, err)
        }
      }

      // Remove the default offline calendar if we connected at least one account
      if (connected > 0) {
        const { calendars, events, deleteCalendar } = useCalendarStore.getState()
        const offlineCal = calendars.find((c) => c.id === 'default')
        if (offlineCal && !events.some((e) => e.calendarId === 'default')) {
          deleteCalendar('default')
        }
      }
      return failures
    },
    [addAccount, updateAccount]
  )
  const {
    start,
    failed: provisioningFailed,
    retry: retryProvisioning,
  } = useProvisioning(applyAccounts)

  useEffect(() => {
    if (!writer || !isWriter() || !isUnlocked || !hasPreconfiguredAccounts || autoConnectDone)
      return
    autoConnectDone = true
    void start()
  }, [start, isUnlocked, hasPreconfiguredAccounts, writer])

  // Each caller owns its scope and cancellation. Iterate the live queue so a
  // manual request can finish a stopped timer's work without replaying accounts.
  type Request = { ids: string[]; active?: () => boolean; paused: Set<string> }
  type Sweep = {
    manual: Set<string>
    requests: Request[]
    results: Map<string, string | null>
    done: Promise<void>
  }
  const sweep = useRef<Sweep | null>(null)
  const syncAll = useCallback(
    (options?: { active?: () => boolean; accountIds?: string[] }): Promise<void> => {
      if (!options?.active && !hasSyncAccess()) {
        return Promise.reject(new Error('Calendar sync cancelled'))
      }
      const ids = options?.accountIds ?? accounts.map((account) => account.id)
      const request: Request = { ids, active: options?.active, paused: new Set() }
      let start!: (work: Promise<void>) => void
      const current: Sweep = sweep.current ?? {
        manual: new Set(),
        requests: [],
        results: new Map(),
        // Publish the completion promise before syncAccount updates subscribers.
        done: trackTabWork(
          new Promise<void>((resolve) => {
            start = resolve
          })
        ),
      }
      current.requests.push(request)
      if (!request.active) {
        for (const id of ids) {
          const run = inFlightSyncs.get(id)
          if (run && !run.fetchOnly) run.manual = true
        }
      }
      if (!sweep.current) {
        sweep.current = current
        const run = async () => {
          try {
            for (const pending of current.requests) {
              for (const id of pending.ids) {
                if (current.results.has(id) && (pending.active || current.manual.has(id))) continue
                const paused = pending.active && hasRejections() && (await isSignInRejected(id))
                if (!hasSyncAccess() || (pending.active && !pending.active())) break
                // Not a shared result: a manual request still syncs this account.
                if (paused) {
                  pending.paused.add(id)
                  continue
                }
                const manual = current.requests.some((r) => !r.active && r.ids.includes(id))
                const task = syncAccount(id, manual)
                const run = inFlightSyncs.get(id)
                try {
                  await task
                  current.results.set(id, null)
                } catch (err) {
                  console.warn(`[CalDAV] Sync failed for account ${id}:`, err)
                  // Do not hand the result of an attempt that stopped early to a
                  // manual request, whenever that joined this sweep.
                  if (err instanceof AutoSyncStopped) {
                    pending.paused.add(id)
                    continue
                  }
                  current.results.set(id, err instanceof Error ? err.message : String(err))
                } finally {
                  if (manual || (run?.manual && !run.fetchOnly)) current.manual.add(id)
                }
              }
            }
          } finally {
            sweep.current = null
          }
        }
        start(run())
      }
      return current.done.then(() => {
        const errors = ids
          .map((id) => {
            if (!request.active && !current.manual.has(id)) return undefined
            if (!current.results.has(id) && request.paused.has(id)) return SIGN_IN_REJECTED
            return current.results.get(id)
          })
          .filter((error) => error !== null)
        if (errors.includes(undefined)) throw new Error('Calendar sync cancelled')
        if (errors.length) throw new Error(`Sync finished with errors: ${errors.join('; ')}`)
      })
    },
    [accounts, syncAccount]
  )

  const resyncAll = useCallback(async (): Promise<void> => {
    // A sync already in flight read the calendars (and their cursors) before
    // the reset and commits those same cursors again when it finishes, which
    // makes the resync a no-op: the next pass logs "skipped, ctag unchanged"
    // and the resources it missed stay missing. Let every in-flight sync settle
    // first, then clear the cursors and take the full-listing path. A sync that
    // starts during the wait is picked up by the next loop.
    while (sweep.current || inFlightSyncs.size > 0) {
      await Promise.allSettled([
        sweep.current?.done,
        ...Array.from(inFlightSyncs.values(), (run) => run.done),
      ])
    }
    for (const calendar of storage.getAllCalendars()) {
      storage.updateCalendar(calendar.id, { syncToken: null, ctag: null })
    }
    await syncAll()
  }, [syncAll])

  const createEvent = useCallback(
    async (calendarId: string, input: CalendarEvent): Promise<void> => {
      const event = withAutoCategories(input)
      if (caldavDebugMode) {
        console.log('[CalDAV] createEvent called:', {
          calendarId,
          eventId: event.id,
          eventTitle: event.title,
        })
      }

      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (caldavDebugMode) {
        console.log('[CalDAV] Looking up calendar:', {
          calendarId,
          foundCalendar: !!calendar,
          calendar,
          accountId: calendar?.accountId,
        })
        console.log(
          '[CalDAV] Available calendars:',
          allCalendars.map((c) => ({ id: c.id, accountId: c.accountId, name: c.name }))
        )
        console.log(
          '[CalDAV] Available accounts:',
          allAccounts.map((a) => ({ id: a.id, name: a.name }))
        )
      }

      if (!calendar || !account) {
        console.warn('[CalDAV] createEvent: No calendar or account found', {
          calendarId,
          calendarFound: !!calendar,
          accountFound: !!account,
        })
        // Offline / sample-data mode: no CalDAV accounts configured, so there is
        // nothing to sync. Skip silently instead of surfacing a sync error.
        if (allAccounts.length === 0) return
        showToast(i18n.t('errors:sync.eventSyncRetry'))
        return
      }

      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) {
          throw new Error('Credentials not found')
        }

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)

        const eventWithSequence: CalendarEvent = {
          ...event,
          sequence: 0,
        }

        if (caldavDebugMode) {
          console.log('[CalDAV] Pushing event to server...')
        }

        const { url, etag } = await engine.pushEvent(eventWithSequence)

        if (caldavDebugMode) {
          console.log('[CalDAV] Event pushed successfully!')
        }

        // Capture the server-assigned etag so the next sync round-trip
        // sends If-Match against the current server resource. Without this
        // we'd send the empty pre-push etag and strict servers (Radicale,
        // iCloud) would reject the next update.
        storeUpdateEvent(event.id, { resourceHref: url, etag, syncStatus: 'synced' })

        storage.updateAccountLastSync(account.id)
        processPendingChanges()
      } catch (error) {
        if (caldavDebugMode) {
          console.log('[CalDAV] createEvent failed, adding to pending changes:', error)
        }
        storage.addPendingChange({
          type: 'create',
          eventId: event.id,
          calendarId,
          data: JSON.stringify(event),
        })
        // Mark the event as failed in the store so the user can see the sync error
        storeUpdateEvent(event.id, { syncStatus: 'failed' })
        setSyncState((prev) => ({
          ...prev,
          pendingChanges: prev.pendingChanges + 1,
        }))
        throw error
      }
    },
    [caldavDebugMode, storeUpdateEvent]
  )

  /**
   * Create every component of ONE calendar object resource in a single PUT.
   *
   * A recurrence master and its RECURRENCE-ID overrides share a UID and MUST
   * live in one resource (RFC 4791 §4.1); `createEvent` writes one resource
   * per component, which splits them. Used by .ics import, where a file
   * routinely carries a master plus overrides under the same UID.
   *
   * `putEventGroup` sends an empty `If-Match` on purpose (tsdav drops a falsy
   * one), so a retried import overwrites its own partial result rather than
   * 412-ing the way tsdav's `If-None-Match: *` create would.
   */
  const createEventGroup = useCallback(
    async (calendarId: string, events: CalendarEvent[]): Promise<void> => {
      if (events.length === 0) return

      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      // Local-only calendar, or sample-data mode with no accounts: the events
      // are already in the store and there is nothing to sync.
      if (!calendar || !account) {
        if (allAccounts.length === 0) return
        showToast(i18n.t('errors:sync.eventSyncRetry'))
        return
      }

      // Same convention as createEvent: a freshly created resource starts at
      // SEQUENCE 0 regardless of what the source file claimed.
      const group = events.map((event) => ({ ...withAutoCategories(event), sequence: 0 }))
      const master = group.find((event) => !event.recurrenceId) ?? group[0]

      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) throw new Error('Credentials not found')

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)
        const { url, etag } =
          group.length > 1 ? await engine.putEventGroup(group) : await engine.pushEvent(master)

        for (const event of group) {
          storeUpdateEvent(event.id, { resourceHref: url, etag, syncStatus: 'synced' })
        }
        storage.updateAccountLastSync(account.id)
        processPendingChanges()
      } catch (error) {
        // Queue the whole group as one 'create' — that handler already accepts
        // a { events: [...] } payload and replays it through putEventGroup, so
        // an offline import lands as a single resource when the network returns.
        storage.addPendingChange({
          type: 'create',
          eventId: master.id,
          calendarId,
          data: JSON.stringify({ events: group }),
        })
        for (const event of group) {
          storeUpdateEvent(event.id, { syncStatus: 'failed' })
        }
        setSyncState((prev) => ({ ...prev, pendingChanges: prev.pendingChanges + 1 }))
        throw error
      }
    },
    [storeUpdateEvent, processPendingChanges]
  )

  const saveRecurrenceOverrideFn = useCallback(
    async (
      calendarId: string,
      master: CalendarEvent,
      exception: CalendarEvent | null,
      removedExceptionIds: string[] = []
    ): Promise<void> => {
      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((item) => item.id === calendarId)
      const account = allAccounts.find((item) => item.id === calendar?.accountId)

      // Local-only calendars have no remote resource to update.
      if (!calendar) {
        storeUpdateEvent(master.id, master)
        for (const eventId of removedExceptionIds) storeDeleteEvent(eventId)
        if (exception) storeAddEvent(exception)
        return
      }
      if (!account) throw new Error('Calendar account not found')

      const uid = master.uid || master.id
      const existingOverrides = useCalendarStore
        .getState()
        .events.filter(
          (event) =>
            event.id !== exception?.id &&
            (!event.resourceHref || event.resourceHref === master.resourceHref) &&
            !removedExceptionIds.includes(event.id) &&
            event.calendarId === calendarId &&
            Boolean(event.recurrenceId) &&
            (event.uid === uid || event.recurrenceMasterId === master.id)
        )
      const masterWithSequence = { ...master, uid, sequence: (master.sequence ?? 0) + 1 }
      const normalizedException = exception
        ? {
            ...exception,
            uid,
            recurrenceMasterId: master.id,
            sequence: masterWithSequence.sequence,
          }
        : null

      const groupedEvents = withResourceSiblings(
        [
          masterWithSequence,
          ...existingOverrides,
          ...(normalizedException ? [normalizedException] : []),
        ],
        useCalendarStore.getState().events,
        master.resourceHref,
        removedExceptionIds
      )
      const queueGroup = (): void => {
        storeUpdateEvent(master.id, { ...masterWithSequence, syncStatus: 'pending' })
        for (const eventId of removedExceptionIds) storeDeleteEvent(eventId)
        if (normalizedException) {
          storeAddEvent({ ...normalizedException, syncStatus: 'pending' })
        }
        storage.addPendingChange({
          type: 'update',
          eventId: master.id,
          calendarId,
          data: JSON.stringify(masterWithSequence),
        })
        setSyncState((prev) => ({ ...prev, pendingChanges: storage.getPendingChanges().length }))
      }
      if (hasQueuedWrite(calendarId, master.id)) {
        queueGroup()
        await processPendingChanges()
        return
      }
      let url: string
      let etag: string
      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) throw new Error('Credentials not found')

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)
        ;({ url, etag } = await engine.updateEventGroup(groupedEvents, master.etag ?? ''))
      } catch (error) {
        // R2.7 — Offline or a failed PUT must not silently swallow the edit.
        // Everything here used to be written only after a successful round
        // trip, so a dropped connection lost the change entirely with no toast
        // and nothing queued — and completing a recurring task now routes
        // through this function, which made that path much easier to hit.
        // Apply the change locally, queue a replay of the master (whose update
        // rebuilds the whole group), and let the caller see the throw.
        queueGroup()
        showToast(i18n.t('errors:sync.genericSyncRetry'))
        throw error
      }

      for (const groupedEvent of groupedEvents) {
        storeUpdateEvent(groupedEvent.id, { resourceHref: url, etag, syncStatus: 'synced' })
      }
      storeUpdateEvent(master.id, {
        ...masterWithSequence,
        resourceHref: url,
        etag,
        syncStatus: 'synced',
      })
      for (const eventId of removedExceptionIds) storeDeleteEvent(eventId)
      if (normalizedException) {
        storeAddEvent({
          ...normalizedException,
          resourceHref: url,
          etag,
          syncStatus: 'synced',
        })
      }
      storage.updateAccountLastSync(account.id)
    },
    [storeAddEvent, storeDeleteEvent, storeUpdateEvent, processPendingChanges]
  )

  const saveRollingTaskCompletionFn = useCallback(
    (calendarId: string, plan: RollingWritePlan): Promise<void> => {
      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((item) => item.id === calendarId)
      const account = allAccounts.find((item) => item.id === calendar?.accountId)

      const uid = plan.master.uid || plan.master.id
      const masterWithSequence = {
        ...plan.master,
        uid,
        sequence: (plan.master.sequence ?? 0) + 1,
      }
      const copy =
        plan.kind === 'roll'
          ? { ...plan.completedCopy, uid: plan.completedCopy.uid || plan.completedCopy.id }
          : null
      const convertedOverrides = plan.convertedOverrides.map((converted) => ({
        ...converted,
        uid: converted.uid || converted.id,
      }))

      // Local-only calendars have no remote resource to update.
      if (!calendar) {
        storeUpdateEvent(plan.master.id, masterWithSequence)
        for (const eventId of plan.removedOverrideIds) storeDeleteEvent(eventId)
        if (copy) storeAddEvent(copy)
        for (const converted of convertedOverrides) storeAddEvent(converted)
        return Promise.resolve()
      }
      if (!account) return Promise.reject(new Error('Calendar account not found'))

      storeUpdateEvent(plan.master.id, { ...masterWithSequence, syncStatus: 'pending' })
      for (const eventId of plan.removedOverrideIds) storeDeleteEvent(eventId)
      if (copy) storeAddEvent({ ...copy, syncStatus: 'pending' })
      for (const converted of convertedOverrides)
        storeAddEvent({ ...converted, syncStatus: 'pending' })

      return enqueueRollingWrite(`${calendarId}|${plan.master.id}`, async () => {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) throw new Error('Credentials not found')

        // Read the href/etag now rather than from the plan: an earlier queued
        // completion of this master may have just created or rewritten the
        // resource, and PUTting against the stale etag would 412.
        const state = useCalendarStore.getState()
        const liveMaster = state.events.find((event) => event.id === plan.master.id)
        const masterForWrite = {
          ...masterWithSequence,
          resourceHref: liveMaster?.resourceHref ?? masterWithSequence.resourceHref,
          etag: liveMaster?.etag ?? masterWithSequence.etag,
        }
        const existingOverrides = state.events.filter(
          (event) =>
            event.id !== copy?.id &&
            !plan.removedOverrideIds.includes(event.id) &&
            !convertedOverrides.some((converted) => converted.id === event.id) &&
            event.calendarId === calendarId &&
            Boolean(event.recurrenceId) &&
            (event.uid === uid || event.recurrenceMasterId === plan.master.id)
        )
        const groupedEvents = withResourceSiblings(
          [masterForWrite, ...existingOverrides],
          state.events,
          masterForWrite.resourceHref,
          plan.removedOverrideIds
        )

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)

        let failure: unknown = null
        try {
          const written = await engine.updateEventGroup(groupedEvents, masterForWrite.etag ?? '')
          for (const groupedEvent of groupedEvents) {
            storeUpdateEvent(groupedEvent.id, {
              resourceHref: written.url,
              etag: written.etag,
              syncStatus: 'synced',
            })
          }
        } catch (error) {
          // Same contract as the override write: the change is already local, so
          // queue it for replay instead of letting a dropped connection lose it.
          failure = error
          storeUpdateEvent(plan.master.id, { syncStatus: 'pending' })

          const queued =
            useCalendarStore.getState().events.find((event) => event.id === plan.master.id) ??
            masterWithSequence
          storage.addPendingChange({
            type: 'update',
            eventId: plan.master.id,
            calendarId,
            data: JSON.stringify(queued),
          })
          setSyncState((prev) => ({ ...prev, pendingChanges: prev.pendingChanges + 1 }))
        }

        // The completed copy and any converted legacy overrides are new
        // single-VTODO resources, each created on its own so one failure is
        // queued without losing the others.
        const newStandaloneEvents = [...(copy ? [copy] : []), ...convertedOverrides]
        for (const standalone of newStandaloneEvents) {
          try {
            const created = await engine.pushEvent(standalone)
            storeUpdateEvent(standalone.id, {
              resourceHref: created.url,
              etag: created.etag,
              syncStatus: 'synced',
            })
          } catch (error) {
            failure ??= error
            storeUpdateEvent(standalone.id, { syncStatus: 'pending' })
            storage.addPendingChange({
              type: 'create',
              eventId: standalone.id,
              calendarId,
              data: JSON.stringify(standalone),
            })
            setSyncState((prev) => ({ ...prev, pendingChanges: prev.pendingChanges + 1 }))
          }
        }

        if (failure) {
          showToast(i18n.t('errors:sync.genericSyncRetry'))
          throw failure
        }

        storage.updateAccountLastSync(account.id)
      })
    },
    [storeAddEvent, storeDeleteEvent, storeUpdateEvent]
  )

  const updateEventFn = useCallback(
    async (calendarId: string, input: CalendarEvent): Promise<void> => {
      const event = withAutoCategories(input)
      if (caldavDebugMode) {
        console.log('[CalDAV] updateEvent called:', {
          calendarId,
          eventId: event.id,
          eventTitle: event.title,
        })
      }

      // R2.7 — Never PUT a task override as a standalone resource. RFC 4791
      // §4.1 requires every component sharing a UID to live in one calendar
      // object resource; splitting them orphans the override on its own href
      // and trips detectUidCollisions. Route it through the group write, which
      // rebuilds the master's resource with every override in it. (VEVENT
      // overrides reach the same place via withResourceSiblings below, since
      // they already carry the master's resourceHref.)
      if (event.type === 'task' && event.recurrenceId) {
        const master = findRecurrenceMaster(event)
        // Only when the two already share a resource, mirroring deleteEvent.
        // Nextcloud Tasks PUTs its exceptions to a SEPARATE href; folding such
        // an override into the master's resource here would write a second
        // copy while leaving the original standalone resource on the server,
        // and it would come back as a duplicate on the next sync. Rewriting
        // its own resource in place is correct there.
        if (master && (!event.resourceHref || master.resourceHref === event.resourceHref)) {
          await saveRecurrenceOverrideFn(calendarId, master, event, [])
          return
        }
      }

      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (!calendar || !account) {
        console.warn('[CalDAV] updateEvent: No calendar or account found', {
          calendarId,
          calendarFound: !!calendar,
          accountFound: !!account,
        })
        // Offline / sample-data mode: no CalDAV accounts configured, so there is
        // nothing to sync. Skip silently instead of surfacing a sync error.
        if (allAccounts.length === 0) return
        showToast(i18n.t('errors:sync.eventSyncRetry'))
        return
      }

      if (hasQueuedWrite(calendarId, event.id)) {
        storage.addPendingChange({
          type: 'update',
          eventId: event.id,
          calendarId,
          data: JSON.stringify(event),
        })
        storeUpdateEvent(event.id, { syncStatus: 'pending' })
        await processPendingChanges()
        return
      }

      // Computed inside the try (needs the store + client), but consumed by the
      // catch: a failed move must re-queue the WHOLE recurrence group, not just
      // the master, or a replayed move silently strips the series' overrides.
      let groupedEvents: CalendarEvent[] = []

      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) {
          throw new Error('Credentials not found')
        }

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)

        // Bug 29 fix: only increment sequence if event data actually changed.
        // Unconditional increment causes false conflict detection.
        const existingEvent = useCalendarStore.getState().events.find((e) => e.id === event.id)
        const hasChanged =
          !existingEvent ||
          existingEvent.title !== event.title ||
          existingEvent.description !== event.description ||
          existingEvent.location !== event.location ||
          existingEvent.start !== event.start ||
          existingEvent.end !== event.end ||
          existingEvent.isAllDay !== event.isAllDay ||
          existingEvent.transparency !== event.transparency ||
          existingEvent.rruleString !== event.rruleString ||
          existingEvent.completed !== event.completed ||
          existingEvent.priority !== event.priority ||
          existingEvent.parentTaskId !== event.parentTaskId ||
          existingEvent.dueDate !== event.dueDate ||
          existingEvent.type !== event.type ||
          JSON.stringify(existingEvent.categories ?? []) !==
            JSON.stringify(event.categories ?? []) ||
          JSON.stringify(existingEvent.recurrence) !== JSON.stringify(event.recurrence) ||
          JSON.stringify(existingEvent.reminders) !== JSON.stringify(event.reminders) ||
          JSON.stringify(existingEvent.excludedDates) !== JSON.stringify(event.excludedDates) ||
          JSON.stringify(existingEvent.attachments ?? []) !==
            JSON.stringify(event.attachments ?? [])

        const currentSequence = event.sequence ?? 0
        const eventWithSequence: CalendarEvent = {
          ...event,
          sequence: hasChanged ? currentSequence + 1 : currentSequence,
        }

        if (caldavDebugMode) {
          console.log('[CalDAV] Updating event on server...')
        }

        // Which collection does this event live in RIGHT NOW? It cannot be read
        // from the store: the modal writes the new calendarId locally before
        // calling us, so the only truthful signal is the href's collection.
        const sourceCalendar = event.resourceHref
          ? allCalendars.find((c) => resourceIsInCollection(event.resourceHref as string, c.url))
          : undefined
        const isMove = Boolean(sourceCalendar && sourceCalendar.id !== calendarId)

        const uid = eventWithSequence.uid || eventWithSequence.id
        const overrides = !eventWithSequence.recurrenceId
          ? useCalendarStore.getState().events.filter(
              (candidate) =>
                // Mid-move the master already carries the target calendarId
                // while its overrides still carry the source's, so accept
                // either side — otherwise the series loses its exceptions.
                (candidate.calendarId === calendarId ||
                  (isMove && candidate.calendarId === sourceCalendar?.id)) &&
                (!candidate.resourceHref ||
                  candidate.resourceHref === eventWithSequence.resourceHref) &&
                Boolean(candidate.recurrenceId) &&
                (candidate.uid === uid || candidate.recurrenceMasterId === eventWithSequence.id)
            )
          : []
        groupedEvents = withResourceSiblings(
          [eventWithSequence, ...overrides],
          useCalendarStore.getState().events,
          event.resourceHref
        )

        if (isMove) {
          const sourceEngine = await engineForCalendar(sourceCalendar!, client, account.id)
          const result = await moveEventGroup(groupedEvents, {
            targetEngine: engine,
            sourceEngine,
            sourceHref: event.resourceHref,
            sourceEtag: event.etag,
          })

          // Rewrite every member, not just the master: they all now live in a
          // different collection at a different href.
          for (const id of result.memberIds) {
            storeUpdateEvent(id, {
              calendarId,
              resourceHref: result.url,
              etag: result.etag,
              syncStatus: 'synced',
            })
          }
          storeUpdateEvent(event.id, { sequence: eventWithSequence.sequence })

          if (!result.sourceDeleted && event.resourceHref) {
            // The copy is safely in the new calendar but the old one is still
            // there. Queue the cleanup; until it lands, pendingGuardedEventIds
            // keeps a sync from re-importing the leftover.
            storage.addPendingChange({
              type: 'delete-href',
              eventId: event.id,
              calendarId: sourceCalendar!.id,
              data: JSON.stringify({
                href: event.resourceHref,
                etag: event.etag,
                memberIds: result.memberIds,
              }),
            })
            showToast(
              i18n.t('errors:pending.moveCleanupPending', {
                title: event.title,
                calendar: sourceCalendar!.name,
              })
            )
          }

          storage.updateAccountLastSync(account.id)
          processPendingChanges()
          return
        }

        const { url, etag } =
          groupedEvents.length > 1 && groupedEvents.some((candidate) => !candidate.recurrenceId)
            ? await engine.updateEventGroup(groupedEvents, event.etag ?? '')
            : await engine.updateEvent(eventWithSequence, event.etag ?? '')

        for (const groupedEvent of groupedEvents) {
          storeUpdateEvent(groupedEvent.id, { resourceHref: url, etag, syncStatus: 'synced' })
        }

        if (caldavDebugMode) {
          console.log('[CalDAV] Event updated successfully!')
        }

        // Capture the new etag returned by the server so the next update
        // sends If-Match against the current server resource. Without this
        // we'd keep using the pre-update etag and strict servers would
        // reject subsequent edits as stale.
        storeUpdateEvent(event.id, {
          resourceHref: url,
          etag,
          sequence: eventWithSequence.sequence,
          syncStatus: 'synced',
        })

        storage.updateAccountLastSync(account.id)
        processPendingChanges()
      } catch (error) {
        if (caldavDebugMode) {
          console.log('[CalDAV] updateEvent failed, adding to pending changes:', error)
        }
        const sourceCalendarForRetry = event.resourceHref
          ? storage
              .getAllCalendars()
              .find((c) => resourceIsInCollection(event.resourceHref as string, c.url))
          : undefined

        if (error instanceof MoveLostSourceError) {
          // The source resource is already gone, so replaying a move would have
          // nothing to move. Re-create at the destination instead — the full
          // group (master + detached overrides), never just the master: a
          // series' exceptions must survive the recovery or they are lost.
          storage.addPendingChange({
            type: 'create',
            eventId: event.id,
            calendarId,
            data: JSON.stringify({
              events: groupedEvents.map((e) => ({
                ...e,
                resourceHref: undefined,
                etag: undefined,
              })),
            }),
          })
        } else if (sourceCalendarForRetry && sourceCalendarForRetry.id !== calendarId) {
          // Queue a move, NOT an update: an update replays against the stored
          // href and would write the event straight back into its old calendar.
          storage.addPendingChange({
            type: 'move',
            eventId: event.id,
            calendarId,
            data: JSON.stringify({
              // The full group, not just the master: a replayed move writes
              // every member, so a series' detached overrides survive a
              // failed first attempt.
              events: groupedEvents.length > 0 ? groupedEvents : [event],
              sourceCalendarId: sourceCalendarForRetry.id,
              sourceHref: event.resourceHref,
              sourceEtag: event.etag,
            }),
          })
        } else {
          storage.addPendingChange({
            type: 'update',
            eventId: event.id,
            calendarId,
            data: JSON.stringify(event),
          })
        }
        // Mark the event as failed in the store so the user can see the sync error
        storeUpdateEvent(event.id, { syncStatus: 'failed' })
        setSyncState((prev) => ({
          ...prev,
          pendingChanges: prev.pendingChanges + 1,
        }))
        throw error
      }
    },
    [caldavDebugMode, storeUpdateEvent, saveRecurrenceOverrideFn, processPendingChanges]
  )

  const deleteEventFn = useCallback(
    async (calendarId: string, eventId: string): Promise<void> => {
      if (caldavDebugMode) {
        console.log('[CalDAV] deleteEvent called:', { calendarId, eventId })
      }

      // Capture the event data before it might be deleted from the store
      // by the caller's optimistic delete
      const eventData = useCalendarStore.getState().events.find((e) => e.id === eventId)
      // Also check brokenEvents — broken events aren't in events[]
      const brokenData = eventData
        ? null
        : useCalendarStore.getState().brokenEvents.find((be) => be.event.id === eventId)
      const effectiveData = eventData ?? brokenData?.event

      // R2.7 — Deleting a task override must not DELETE its resource: that href
      // holds the master too, so the whole series would vanish. Rewrite the
      // group without this override instead, which is also what "restore this
      // occurrence to what the master says" means in RFC 5545 terms.
      if (effectiveData?.type === 'task' && effectiveData.recurrenceId) {
        const master = findRecurrenceMaster(effectiveData)
        if (master && master.resourceHref === effectiveData.resourceHref) {
          await saveRecurrenceOverrideFn(calendarId, master, null, [eventId])
          return
        }
      }

      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (!calendar || !account) {
        console.warn('[CalDAV] deleteEvent: No calendar or account found', {
          calendarId,
          calendarFound: !!calendar,
          accountFound: !!account,
        })
        // Offline / sample-data mode: no CalDAV accounts configured, so there is
        // nothing to sync. Skip silently instead of surfacing a sync error.
        if (allAccounts.length === 0) return
        showToast(i18n.t('errors:sync.eventSyncRetry'))
        // Re-add to store so the user can see the failure
        if (eventData) {
          storeUpdateEvent(eventId, { syncStatus: 'failed' })
        }
        return
      }

      if (hasQueuedWrite(calendarId, eventId)) {
        storage.addPendingChange({
          type: 'delete',
          eventId,
          calendarId,
          data: JSON.stringify(effectiveData),
        })
        await processPendingChanges()
        return
      }

      // Mark this event as being deleted so a concurrent sync won't re-add it
      // during the server round-trip. Cleared in finally once the outcome is
      // settled (event removed, or a pending-change tombstone written).
      inFlightDeletes.add(eventId)
      try {
        const credential = await getCredentialById(account.credentialId)
        if (!credential) {
          throw new Error('Credentials not found')
        }

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        const engine = new SyncEngine(client, calendarId)

        if (caldavDebugMode) {
          console.log('[CalDAV] Deleting event from server...')
        }

        const eventUrl =
          effectiveData?.resourceHref || `${calendar.url}${eventResourceFilename(eventId)}`
        // Bug 17 fix: use the event's etag from the store instead of empty string
        await engine.deleteEvent(eventUrl, effectiveData?.etag || '')

        // Only remove from store if the UI hasn't already done an optimistic
        // delete (the caller may have already removed it before calling us).
        const stillInStore = useCalendarStore.getState().events.some((e) => e.id === eventId)
        if (stillInStore) {
          storeDeleteEvent(eventId)
        }

        if (caldavDebugMode) {
          console.log('[CalDAV] Event deleted successfully!')
        }

        storage.updateAccountLastSync(account.id)
        processPendingChanges()
      } catch (error) {
        if (caldavDebugMode) {
          console.log('[CalDAV] deleteEvent failed, adding to pending changes:', error)
        }
        storage.addPendingChange({
          type: 'delete',
          eventId,
          calendarId,
          data: effectiveData ? JSON.stringify(effectiveData) : undefined,
        })
        // Re-add the event to the store with syncStatus='failed' so the user
        // can see it and retry the deletion
        if (eventData) {
          storeAddEvent({ ...eventData, syncStatus: 'failed' })
        }
        setSyncState((prev) => ({
          ...prev,
          pendingChanges: prev.pendingChanges + 1,
        }))
        throw error
      } finally {
        // Outcome is settled: either the event is gone (success) or a pending
        // delete tombstone now guards it (failure). Safe to stop shadowing it.
        inFlightDeletes.delete(eventId)
      }
    },
    [
      caldavDebugMode,
      storeDeleteEvent,
      storeAddEvent,
      saveRecurrenceOverrideFn,
      processPendingChanges,
    ]
  )

  // Delete a specific CalDAV resource by its raw href rather than by local
  // event id. Needed for duplicate-UID "loser" resources (#22 follow-up):
  // those never get a local CalendarEvent (they're skipped to avoid
  // clobbering the kept event), so the usual eventId-based lookup/URL
  // reconstruction in deleteEventFn doesn't apply — the href is all we have.
  const deleteEventByHref = useCallback(async (calendarId: string, href: string): Promise<void> => {
    const allCalendars = storage.getAllCalendars()
    const allAccounts = storage.getAllAccounts()
    const calendar = allCalendars.find((c) => c.id === calendarId)
    const account = allAccounts.find((a) => a.id === calendar?.accountId)

    if (!calendar || !account) {
      throw new Error('No CalDAV account found for this calendar')
    }

    const credential = await getCredentialById(account.credentialId)
    if (!credential) {
      throw new Error('Credentials not found')
    }

    const client = await createCalendarBackend(
      account.serverUrl,
      credential,
      account.proxyUrl,
      account.protocol
    )
    const engine = new SyncEngine(client, calendarId)
    await engine.deleteEvent(href, '')
  }, [])

  // Retry all events in the store that have syncStatus='failed'
  const retryAllFailedSyncs = useCallback(async (): Promise<{
    succeeded: number
    failed: number
  }> => {
    if (caldavDebugMode) {
      console.log('[CalDAV] Retrying all failed syncs...')
    }

    const failedEvents = useCalendarStore.getState().events.filter((e) => e.syncStatus === 'failed')

    console.log(`[CalDAV] Retrying ${failedEvents.length} failed events...`)

    let succeeded = 0
    let failed = 0

    for (const event of failedEvents) {
      if (!hasSyncAccess()) break
      // Check if there's already a pending change for this event
      const pendingChanges = storage.getPendingChanges()
      const existingChange = pendingChanges.find((c) => c.eventId === event.id)

      if (existingChange) {
        if (existingChange.conflict) continue
        // A pending change already exists; rely on processPendingChanges
        // to retry it, but mark the event as pending in the meantime
        storeUpdateEvent(event.id, { syncStatus: 'pending' })
        continue
      }

      // Determine the calendar and account
      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === event.calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (!calendar || !account) {
        console.warn(`[CalDAV] Cannot retry event ${event.id}: no calendar or account`)
        continue
      }

      const connected = replayConnection(calendar, account)
      const ready = () =>
        hasSyncAccess() &&
        connected() &&
        !storage.getPendingChanges().some((change) => change.eventId === event.id)
      try {
        const credential = await getCredentialById(account.credentialId)
        if (!ready()) continue
        if (!credential) {
          throw new Error('Credentials not found')
        }

        const client = await createCalendarBackend(
          account.serverUrl,
          credential,
          account.proxyUrl,
          account.protocol
        )
        if (!ready()) continue
        const engine = new SyncEngine(client, event.calendarId, () => {
          if (!ready()) throw cancelledReplay
        })

        if (event.resourceHref || event.etag) {
          // Event previously existed on server; update it
          const { url, etag } = await engine.updateEvent(event, event.etag ?? '')
          storeUpdateEvent(event.id, { resourceHref: url, etag, syncStatus: 'synced' })
        } else {
          // Event is new; create it
          const { url, etag } = await engine.pushEvent({ ...event, sequence: event.sequence ?? 0 })
          storeUpdateEvent(event.id, { resourceHref: url, etag, syncStatus: 'synced' })
        }

        succeeded++
      } catch (error) {
        if (error === cancelledReplay || !ready()) continue
        // Failed again; store a pending change for background retry
        storage.addPendingChange({
          type: event.resourceHref || event.etag ? 'update' : 'create',
          eventId: event.id,
          calendarId: event.calendarId,
          data: JSON.stringify(event),
        })
        failed++
      }
    }

    // Queue-only deletes need replay even if no failed event remains visible.
    const replay = await processPendingChanges()
    const remaining = storage.getPendingChanges()
    setSyncState((prev) => ({ ...prev, pendingChanges: remaining.length }))
    return {
      succeeded: succeeded + (replay?.succeeded ?? 0),
      failed: Math.max(remaining.length, replay?.failed ?? failed),
    }
  }, [caldavDebugMode, storeUpdateEvent, processPendingChanges])

  // Calendar management methods
  const createCalDAVCalendar = useCallback(
    async (accountId: string, options: CreateCalendarOptions): Promise<CalDAVCalendar> => {
      const account = storage.getAccountById(accountId)
      if (!account) {
        throw new Error('Account not found')
      }

      const credential = await getCredentialById(account.credentialId)
      if (!credential) {
        throw new Error('Credentials not found')
      }

      const client = await createCalendarBackend(
        account.serverUrl,
        credential,
        account.proxyUrl,
        account.protocol
      )
      const newCalendar = await client.createCalendar(options)

      // Set the correct accountId before saving
      newCalendar.accountId = accountId

      // A color chosen at creation is local intent. A server that does not store
      // calendar-color will report the default, which must not replace it.
      if (options.color !== undefined) newCalendar.serverColor = DEFAULT_CALENDAR_COLOR

      const releaseCalendars = reserveCalendars([newCalendar], account.protocol, accountId)
      try {
        storage.saveCalendar(newCalendar)
      } finally {
        releaseCalendars?.()
      }
      storeAddCalendar({
        id: newCalendar.id,
        name: newCalendar.name,
        color: newCalendar.color,
        isVisible: true,
        isDefault: false,
        accountId,
        showTasksInViews: true,
        supportedComponents: newCalendar.supportedComponents,
      })

      setCalendars(storage.getAllCalendars())

      return newCalendar
    },
    [storeAddCalendar]
  )

  const updateCalDAVCalendar = useCallback(
    async (calendarId: string, options: UpdateCalendarOptions): Promise<void> => {
      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (!calendar || !account) {
        throw new Error('Calendar or account not found')
      }

      const credential = await getCredentialById(account.credentialId)
      if (!credential) {
        throw new Error('Credentials not found')
      }

      const client = await createCalendarBackend(
        account.serverUrl,
        credential,
        account.proxyUrl,
        account.protocol
      )

      // Save a chosen color before the network, so a server that rejects
      // calendar-color cannot lose it. `serverColor` remembers what the server
      // holds; the caller still gets the error and can surface it.
      if (options.color !== undefined) {
        const colorUpdate = { color: options.color }
        storage.updateCalendar(calendarId, {
          ...colorUpdate,
          serverColor: calendar.serverColor ?? calendar.color,
        })
        storeUpdateCalendar(calendarId, colorUpdate)
        setCalendars(storage.getAllCalendars())
      }

      await client.updateCalendar(calendar.url, options)

      // Server-owned fields land only after the server accepted them.
      const updates: Partial<CalDAVCalendar> = {}
      if (options.name !== undefined) updates.name = options.name
      if (options.color !== undefined) updates.color = options.color
      if (Object.keys(updates).length > 0) {
        storage.updateCalendar(calendarId, updates)
        storeUpdateCalendar(calendarId, updates)
        setCalendars(storage.getAllCalendars())
      }
    },
    [storeUpdateCalendar]
  )

  const deleteCalDAVCalendar = useCallback(
    async (calendarId: string): Promise<void> => {
      const allCalendars = storage.getAllCalendars()
      const allAccounts = storage.getAllAccounts()
      const calendar = allCalendars.find((c) => c.id === calendarId)
      const account = allAccounts.find((a) => a.id === calendar?.accountId)

      if (!calendar || !account) {
        throw new Error('Calendar or account not found')
      }

      const credential = await getCredentialById(account.credentialId)
      if (!credential) {
        throw new Error('Credentials not found')
      }

      const client = await createCalendarBackend(
        account.serverUrl,
        credential,
        account.proxyUrl,
        account.protocol
      )
      await client.deleteCalendar(calendar.url)

      // Remove from local storage
      storage.discardCalendarChanges(new Set([calendarId]))
      storage.deleteCalendar(calendarId)
      storeDeleteCalendar(calendarId)

      setCalendars(storage.getAllCalendars())
    },
    [storeDeleteCalendar]
  )

  // Background syncs are deliberately absent: they run on a timer with no one
  // waiting on them, and the sidebar already animates while they do.
  const trackedCreateEvent = useMemo(
    () => tracked(i18n.t('caldav:progress.savingEvent'), createEvent),
    [createEvent]
  )
  const trackedCreateEventGroup = useMemo(
    () => tracked(i18n.t('caldav:progress.savingEvents'), createEventGroup),
    [createEventGroup]
  )
  const trackedUpdateEvent = useMemo(
    () => tracked(i18n.t('caldav:progress.savingEvent'), updateEventFn),
    [updateEventFn]
  )
  const trackedSaveRecurrenceOverride = useMemo(
    () => tracked(i18n.t('caldav:progress.savingEvent'), saveRecurrenceOverrideFn),
    [saveRecurrenceOverrideFn]
  )
  const trackedSaveRollingTaskCompletion = useMemo(
    () => tracked(i18n.t('caldav:progress.savingEvent'), saveRollingTaskCompletionFn),
    [saveRollingTaskCompletionFn]
  )
  const trackedDeleteEvent = useMemo(
    () => tracked(i18n.t('caldav:progress.deletingEvent'), deleteEventFn),
    [deleteEventFn]
  )
  const trackedDeleteEventByHref = useMemo(
    () => tracked(i18n.t('caldav:progress.deletingEvent'), deleteEventByHref),
    [deleteEventByHref]
  )
  const trackedCreateCalendar = useMemo(
    () => tracked(i18n.t('caldav:progress.creatingCalendar'), createCalDAVCalendar),
    [createCalDAVCalendar]
  )
  const trackedUpdateCalendar = useMemo(
    () => tracked(i18n.t('caldav:progress.savingCalendar'), updateCalDAVCalendar),
    [updateCalDAVCalendar]
  )
  const trackedDeleteCalendar = useMemo(
    () => tracked(i18n.t('caldav:progress.deletingCalendar'), deleteCalDAVCalendar),
    [deleteCalDAVCalendar]
  )

  return {
    accounts,
    calendars,
    syncState,
    provisioningFailed,
    retryProvisioning,
    addAccount,
    removeAccount,
    updateAccount,
    testAccount,
    syncAccount,
    syncAll,
    resyncAll,
    createEvent: trackedCreateEvent,
    createEventGroup: trackedCreateEventGroup,
    updateEvent: trackedUpdateEvent,
    saveRecurrenceOverride: trackedSaveRecurrenceOverride,
    saveRollingTaskCompletion: trackedSaveRollingTaskCompletion,
    deleteEvent: trackedDeleteEvent,
    deleteEventByHref: trackedDeleteEventByHref,
    retryAllFailedSyncs,
    createCalendar: trackedCreateCalendar,
    updateCalendar: trackedUpdateCalendar,
    deleteCalendarFromServer: trackedDeleteCalendar,
  }
}
