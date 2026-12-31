# Offline sync audit — 2026-12-18

The findings below describe `449ada0d` on `fix/calendar-reliability`. The probes used synthetic data, not a live account. Priorities reflect
recoverability, not how often a user will hit the problem.

## Remediation on this branch

- The original foreground lock now supports [multiple tabs](../README.md#use-calino-in-several-tabs)
  on compatible browsers (#375). A reader loads the saved cache without
  migrating it. A broadcast reports a committed change and contains no event
  or contact data. A handover waits for the writer to finish its work and
  release the Web Lock. The next writer reloads both caches under the lock
  before it applies the edit. A timeout cannot grant write access. See
  `e2e/tab-handover.spec.ts` and the delayed PUT in `e2e/all-day-drag.spec.ts`.
  Plain HTTP and older writers retain the waiting screen. See
  `e2e/event-cache-storage.spec.ts`.
- An event form keeps file changes in memory until you save the event.
  A second tab compares the saved attachment metadata to detect a conflict.
  Calino waits for IndexedDB to load the file contents before you can save.
  See the delayed read and file replacement tests in `e2e/tab-handover.spec.ts`.
- **Reset this device** clears the profile marker with the other local data.
  Calino then tells the other tabs to reload. A tab that missed the message
  checks the marker under the writer lock before it can save. This also
  applies if the browser uses localStorage for the event cache.
- Contact photos live in a separate IndexedDB database. A writer must save
  inline photos before it replaces an older contact list. During a refresh,
  the reader restores the photos before it can accept edits. Only the writer
  can interpret a missing photo as a deletion. See the migration and handover
  tests in `src/store/__tests__/contactStore.persist.test.ts` and
  `e2e/tab-handover.spec.ts`.
- Calendar replay identifies a specific queued edit, not just an event. A
  replacement inherits its predecessor’s confirmed resource version, not its
  content. `e2e/sync-queue.spec.ts` holds the first PUT open while editing.
- A stale version triggers a comparison against the tagged original. Only
  unchanged content (ignoring CRLF vs LF) or explicit local-wins permits a
  retry. Otherwise the server stays untouched and the local intent remains
  paused. Editing or retrying rechecks the policy; a retry is not force-save.
- Missing credentials and discovery metadata no longer spend the retry budget.
  Explicit removal clears the affected writes. Reconciliation protects pending
  recurrence resources, including deleted overrides and split-resource masters.
  Hook and queue tests cover credential unlock and recurrence dependencies.
- CardDAV retains skipped writes and carries an acknowledged create’s URL and
  ETag into intervening edits. `e2e/carddav-incremental-sync.spec.ts` checks
  the server copy after losing and rediscovering the address book.

## Reproduced

1. **Stale tabs can lose or resurrect local data.** In two pages sharing a
   fresh Chromium context, hydrate `useCalendarStore` in both before writing.
   Append local event A in the first, then B in the second, awaiting
   `isCacheSaved('calino-storage')` after each. Both return true; a third
   page hydrates only B. Clear the cache and localStorage in the third page,
   then edit in the first: A returns. The test drove the store, not the UI.
   `src/lib/cacheStorage.ts` replaces a whole snapshot, and `cleared` is
   per page. This pattern also covers the contacts queue; that variant was
   not tested. Before shipping #336, protect against stale writes across tabs.
   Compare a revision and reset generation inside the same transaction as
   the write. On conflict, retain unsaved edits and surface recovery, or
   enforce a single writable tab. Serializing writes alone is insufficient.

2. **An old acknowledgement deletes a newer edit.** With an in-memory
   localStorage, call `addPendingChange` for update A. Capture the entry as
   the replay loop does, queue B against the same event/calendar, then call
   `removePendingChange` with A's ID. B disappears. The other tab's cached
   pending count still says one. See `src/features/caldav/sync/accountStorage.ts`
   and `processPendingChanges` in `hooks/useCalDAV.ts`. Give each replacement
   a distinct generation. Check it before marking synced, removing, retrying
   or dropping the entry. Test with a suspended PUT and a second offline edit.

3. **A stale write can overwrite another client's edit.** Exercise
   `applyUpdateWithStaleEtagRecovery` with a fake backend rejecting the old
   ETag with 412, returning a fresh ETag and accepting the second PUT. The
   local payload replaces the remote change without reading the remote body.
   Replay bypasses the normal conflict setting (default `server-wins`).
   Distinguish stale metadata from changed content, respect the configured
   policy and retain conflicting local edits. Test grouped recurrence too.

## Originally found by inspection

- **Temporarily missing credentials consume retries.** The replay loop
  increments counters for missing credentials or calendar/account metadata
  before any DAV request, then discards the queue entry at ten retries.
  Simulate locked credentials over ten online ticks, unlock, and verify
  replay. Distinguish sign-out/removal from temporary unavailability.
- **Unsent exceptions may outlive their master.** A synthetic queued update
  for an exception protected only its ID in `pendingGuardedEventIds`. Full
  reconciliation can prune a missing master while replay reconstructs the
  group from live siblings. Test remote deletion during offline edits for
  both single-resource and split-resource series before changing the guard.
- **CardDAV can acknowledge a skipped write.** `replayPendingChanges` in
  `src/features/carddav/hooks/useCardDAV.ts` appends to `replayedIds` even
  when an update has no URL or no matching book, with removal in `finally`.
  Reproduce with a known contact owner and temporarily undiscovered book.
  Require successful writes or an explicit terminal decision.

## Control: an interrupted single-tab write

In disposable Chromium, commit one snapshot, abort the next real IndexedDB
transaction instead of committing it, then retry normally. The save results
were true / false / true. The failed write preserved the previous snapshot
and the successful retry replaced it. This does not simulate power loss or
an interrupted legacy migration.
