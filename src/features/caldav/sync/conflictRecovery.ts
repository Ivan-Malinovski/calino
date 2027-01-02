import { useCalendarStore } from '@/store/calendarStore'
import type { CalendarEvent } from '@/types'
import { putAttachments } from '@/lib/attachmentStore'
import { putRawIcs } from '@/lib/rawIcsStore'
import { parseICALDataAsyncWithStatus, sameReviewedCalendarData } from '../adapter/iCalendarAdapter'
import { isStrongEtag } from '../client/CalDAVClient'
import { createCalendarBackend } from '../client/createBackend'
import { getCredentialById } from '../client/credentials'
import type { PendingChange } from '../types'
import * as storage from './accountStorage'
import { keepStoredOverrideId } from './keepStoredOverrideId'
import { eventResourceFilename, resourceIsInCollection } from './syncEngine'

export interface ConflictPreview {
  href: string
  etag?: string
  data?: string
  events: CalendarEvent[]
  canWrite: boolean
}

function checkCurrent(change: PendingChange): void {
  if (
    !storage
      .getPendingChanges()
      .some((c) => c.id === change.id && c.conflict && c.data === change.data)
  ) {
    throw new Error('Pending change replaced')
  }
}

/** Never take a version from a different fetch than the one the user reviewed. */
export async function inspectConflict(change: PendingChange): Promise<ConflictPreview> {
  checkCurrent(change)
  const calendar = storage.getAllCalendars().find((c) => c.id === change.calendarId)
  const account = storage.getAllAccounts().find((a) => a.id === calendar?.accountId)
  if (!calendar || !account || (change.type !== 'update' && change.type !== 'delete'))
    throw new Error('Missing calendar')
  const local = JSON.parse(change.data ?? '{}') as CalendarEvent
  const href = local.resourceHref || `${calendar.url}${eventResourceFilename(change.eventId)}`
  if (!resourceIsInCollection(href, calendar.url)) throw new Error('Unexpected collection')
  const credential = await getCredentialById(account.credentialId)
  if (!credential) throw new Error('Account locked')
  const client = await createCalendarBackend(
    account.serverUrl,
    credential,
    account.proxyUrl,
    account.protocol
  )
  // A null multiget is ambiguous. Only an explicit not-found GET means deleted.
  const remote =
    (await client.readCalendarObject?.(calendar.url, href)) ??
    (await client.fetchResourceByHref(href))
  if (!remote) return { href, events: [], canWrite: false }
  const parsed = await parseICALDataAsyncWithStatus(remote.data, calendar.id)
  if (parsed.hadParseFailures || !parsed.events.length) throw new Error('Unreadable version')
  const stored = new Map(
    useCalendarStore
      .getState()
      .events.filter((e) => e.calendarId === calendar.id)
      .map((e) => [e.id, e])
  )
  const events = parsed.events.map((event) => keepStoredOverrideId(event, stored))
  const sameItem = events.some((event) => event.id === change.eventId)
  return {
    href,
    data: remote.data,
    etag: remote.etag,
    events,
    canWrite:
      sameItem && !!remote.etag && (!client.readCalendarObject || isStrongEtag(remote.etag)),
  }
}

function sameServerVersion(preview: ConflictPreview, latest: ConflictPreview): boolean {
  if (latest.href !== preview.href || latest.etag !== preview.etag) return false
  if (latest.data === preview.data) return true
  // Without a validator, keep the exact comparison. A missing resource must
  // never match an existing one, even when both responses lack an ETag.
  if (!latest.etag || !latest.data || !preview.data) return false
  return sameReviewedCalendarData(preview.data, latest.data)
}

export async function resolveConflict(
  change: PendingChange,
  preview: ConflictPreview,
  choice: 'local' | 'server'
): Promise<void> {
  checkCurrent(change)
  if (choice === 'local') {
    if (!preview.canWrite) throw new Error('No safe version to overwrite')
    // Replace the queue identity so a stale dialog or replay cannot acknowledge it.
    storage.addPendingChange({
      type: change.type,
      eventId: change.eventId,
      calendarId: change.calendarId,
      data: JSON.stringify({
        ...JSON.parse(change.data ?? '{}'),
        resourceHref: preview.href,
        etag: preview.etag,
      }),
      reviewed: true,
    })
    return
  }
  // Incremental sync may have already advanced past this resource. Restore the
  // actual server copy now, even when a queued delete has no local event.
  const latest = await inspectConflict(change)
  if (!sameServerVersion(preview, latest)) throw new Error('Version changed')
  checkCurrent(change)
  const state = useCalendarStore.getState()
  const affected = new Set([change.eventId, ...latest.events.map((e) => e.id)])
  for (const event of state.events) {
    if (event.calendarId === change.calendarId && event.resourceHref === latest.href)
      affected.add(event.id)
    else if (
      affected.has(event.id) &&
      (event.calendarId !== change.calendarId ||
        (event.resourceHref && event.resourceHref !== latest.href))
    )
      throw new Error('Conflicting resource')
  }
  if (storage.getPendingChanges().some((c) => c.id !== change.id && affected.has(c.eventId)))
    throw new Error('Related edit pending')
  const upserts = latest.events.map((event): CalendarEvent => ({
    ...event,
    resourceHref: latest.href,
    etag: latest.etag,
    syncStatus: 'synced',
  }))
  for (const event of upserts) {
    if (event.attachments?.some((a) => a.href.startsWith('data:'))) {
      await putAttachments(event.id, event.attachments)
      event.attachments = event.attachments.map((a) => ({
        ...a,
        href: a.href.startsWith('data:') ? '' : a.href,
      }))
    }
  }
  checkCurrent(change)
  state.applyEventChanges({ upserts, deleteIds: [...affected] })
  storage.removePendingChange(change.id)
  if (latest.data)
    await putRawIcs(latest.href, change.calendarId, latest.data, latest.etag).catch(() => {})
}
