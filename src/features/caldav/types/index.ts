/** Wire protocol an account talks. Absent on stored accounts means `caldav`. */
export type CalendarProtocol = 'caldav' | 'jmap'

export interface CalDAVAccount {
  collections?: import('../sync/collectionSelection').CollectionSelection
  id: string
  name: string
  serverUrl: string
  /** Detected when the account is added; accounts created before JMAP support omit it. */
  protocol?: CalendarProtocol
  proxyUrl: string | null
  username: string
  credentialId: string
  /** Original server URL from the config that provisioned this account. */
  provisionedServerUrl?: string
  createdAt: string
  lastSyncAt: string | null
  /**
   * The user's own calendar user address (RFC 6638 §2.4.1), without the
   * `mailto:` scheme. `null` once the server answered without a `mailto:`
   * entry; absent when it has not been asked yet (accounts stored by older
   * versions, or after the principal changed).
   */
  calendarUserAddress?: string | null
  /** The principal's DAV:displayname, when the server reports one. */
  principalDisplayName?: string
}

/** Who the signed-in user is to the server's scheduling: their own principal. */
export interface CalendarUser {
  /** First `mailto:` entry of CALDAV:calendar-user-address-set, without the scheme. */
  address: string | null
  displayName?: string
}

/** Who owns a calendar shared with the user (RFC 3744 DAV:owner → RFC 6638 address). */
export interface CalendarOwner {
  calendarUrl: string
  /** The owner's calendar user address, without `mailto:`. */
  address: string
  displayName?: string
}

export interface CalDAVCalendar {
  taskStatusVersion?: number
  id: string
  accountId?: string // Set by caller, not by CalDAV client
  url: string
  name: string
  color: string
  /** The server's color as last seen. Sync takes the server color only when it
   *  differs from this, so a local choice the server never stored survives. */
  serverColor?: string
  ctag: string | null
  syncToken: string | null
  isVisible: boolean
  isDefault: boolean
  supportedComponents?: ('VEVENT' | 'VTODO' | 'VJOURNAL')[]
  /** True when the server's current-user-privilege-set grants no write privilege. */
  readOnly?: boolean
  /** cs:subscribed — a CalendarServer subscription; always treated as read-only. */
  isSubscribed?: boolean
  /** cs:calendar-order — server-side ordering hint. */
  calendarOrder?: number
  /**
   * Who shares this calendar with the user, when the server tells: offered as
   * an attendee. Absent for the user's own calendars and for servers that do
   * not report an owner.
   */
  owner?: { email: string; name?: string }
}

/**
 * A collection the server holds as a *subscription* to an external ICS feed
 * (Radicale `VSUBSCRIBED`, resourcetype `cs:subscribed`). The server stores no
 * events for it, only the feed URL, so it never shows up as a CalDAV calendar.
 */
export interface ServerSubscription {
  /** Absolute URL of the collection on the CalDAV server. */
  url: string
  name: string
  color: string
  /** The external ICS feed (`cs:source`), as published by the server. */
  source: string
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'error' | 'offline'
  lastSyncAt: string | null
  error: string | null
  pendingChanges: number
  conflicts: ConflictInfo[]
}

export interface PendingChange {
  id: string
  /**
   * `move` — an event changed calendars; `data` is a MovePendingData and
   * `calendarId` is the TARGET. Distinct from `update` because a replayed
   * update writes to the event's stored href, which is exactly the bug in #86.
   *
   * `delete-href` — remove one leftover resource after a move whose cleanup
   * DELETE failed; `calendarId` is the SOURCE. Distinct from `delete` because
   * that one also removes the event from the local store, which would discard
   * the copy we just successfully moved.
   */
  type: 'create' | 'update' | 'delete' | 'move' | 'delete-href'
  eventId: string
  calendarId: string
  data?: string
  timestamp: string
  retryCount: number
  /** Keep guarding the local edit but pause automatic retries until re-edited or retried. */
  conflict?: boolean
  /** Explicit approval applies only to the exact version reviewed. */
  reviewed?: boolean
}

/** Payload of a `move` pending change (JSON-encoded in `PendingChange.data`). */
export interface MovePendingData {
  events: unknown[]
  sourceCalendarId: string
  sourceHref?: string
  sourceEtag?: string
}

/** Payload of a `delete-href` pending change (JSON-encoded in `PendingChange.data`). */
export interface DeleteHrefPendingData {
  href: string
  etag?: string
  /** Every event that now lives at the moved-to resource; guarded from sync overwrite. */
  memberIds: string[]
}

export interface CalDAVCredentials {
  id: string
  serverUrl: string
  username: string
  password: string
  customHeaders?: Record<string, string>
}

export interface ServerInfo {
  url: string
  productId: string
  capabilities: string[]
}

export interface CalendarQuery {
  start: string
  end: string
  calendarUrl: string
}

export interface SyncResult {
  added: string[]
  updated: string[]
  deleted: string[]
  conflicts: string[]
}

export type ConflictResolution = 'server-wins' | 'local-wins' | 'merge' | 'ask'

export interface ConflictInfo {
  eventId: string
  localVersion: unknown
  serverVersion: unknown
  resolution: ConflictResolution
}

export interface CreateCalendarOptions {
  name: string
  description?: string
  color?: string
  components?: ('VEVENT' | 'VTODO')[]
}

export interface UpdateCalendarOptions {
  name?: string
  description?: string
  color?: string
}
