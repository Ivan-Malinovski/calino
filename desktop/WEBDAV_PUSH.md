# WebDAV Push (#382)

Push refreshes a CalDAV account as soon as its server reports a change. It works
in an open browser tab and in the desktop app (including when hidden in the tray). It is **off by
default**: choose an ntfy server and turn on each account under **Settings →
General → Push updates**. Calino has no default provider.

Nothing runs after you fully quit the desktop app or close the browser tab.
There is no service worker, no browser notification permission and no Android support.

## Requirements

- A CalDAV server on HTTPS with [WebDAV Push](https://bitfireat.github.io/webdav-push/draft-bitfire-webdav-push-00.html),
  such as [RustiCal](https://github.com/lennart-k/rustical). Calino signs in with
  Basic auth. Accounts with custom headers, JMAP and webcal feeds are excluded.
- An ntfy server on HTTPS that you trust, on a different origin from the calendar
  server and proxy. It must allow anonymous UnifiedPush topics (`/up…`).
- In a browser: HTTPS or localhost. Both servers must allow Calino's origin
  through CORS. The calendar server must allow `OPTIONS`, `PROPFIND`, `POST` and
  `DELETE` and expose `Location` and preferably `DAV`.
- With a [CORS proxy](../docs/CORS_PROXY.md), use the current `proxy/server.mjs`.
  Older versions answer every `OPTIONS` request themselves. The proxy
  must use HTTPS unless it runs on this computer. Push messages don't pass through it.

Settings reports failures. Automatic sync keeps its own interval, including Off.

## Who sees what

- The ntfy server sees a random address per account, your IP address and when
  changes happen. Message content is encrypted ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html)).
  It never receives calendar credentials or cookies.
- The calendar server learns the random address and a public key.
- The choice, keys, addresses and registrations are stored in the IndexedDB
  database `calino-push` on this device. They aren't exported, synced, logged or
  sent to other tabs. Private keys are non-extractable. If a browser can't store
  such keys, they stay in memory and Calino registers again after a restart.

A browser and the desktop app have separate profiles. Turn push on in each.

## How it works

One manager runs in the tab that edits (`src/features/desktop/push/`). It opens
one stream per account, for up to 4 accounts and 50 calendars in each. The rest
use scheduled refresh. A message must decrypt with the account's key and name a
topic that the server announced for a selected calendar. It then starts the
automatic fetch-only sync of that account, and messages during a sync cause one more. A
message never supplies a URL, a sync token or calendar data.

Each connection starts with a catch-up sync. Lost connections are retried with
increasing delays. Scheduled refresh (visible browser tabs, and the desktop app)
and JMAP push are independent and have their own settings.

## Registrations

Calino asks for one hour and renews at 80% of the granted time. It reuses the
same address and keys after a reload, a restart or a change of editing tab, and
replaces them after about a week.

- **Locking, switching tabs or closing** closes the stream and keeps the
  registration.
- **Turning push off, deselecting a calendar, editing or removing the account,
  or resetting Calino** removes the registration, using the credentials that
  created it. Only a validated `/push_subscription/<id>` on the calendar server is
  ever deleted.
- **Every address has its own expiry**, and only the one the server confirmed
  counts as registered. Addresses awaiting removal are dropped from the list when
  they expire.
### Registration transitions

The writer serializes mutations on each DAV origin because a POST can return
the same location as an earlier DELETE, even for a different calendar.
Each collection keeps a confirmed address separately from cleanup addresses
and an optional outstanding operation. IndexedDB is the recovery journal.

| Event | Transition |
| --- | --- |
| Start or renew | Save POST intent with an absolute deadline before dispatch. Recheck writer, selection, scope, credential version and intent after credential lookup. |
| Confirmed POST | Promote the returned address. Retire a different predecessor with its original expiry. An unconfirmed lifetime permits cleanup only. |
| Disable or replace | Demote to cleanup only. Save DELETE intent for that owned, unexpired address before dispatch. A failed write prevents dispatch. |
| Definitive answer | A completed DELETE or missing resource clears that address. A refusal clears the operation and permits backoff and retry. |
| Lost answer, timeout or restart with intent | Treat as uncertain. An unanswered POST holds the collection. An unanswered DELETE holds new registrations on that origin until definitive completion or conservative expiry. Retry cannot override this. |
| Expiry | Drop each resource independently. Never extend an old address to its successor's deadline. |
| Handover or lock | Stop streams, preserve the journal and recheck eligibility on resume. |
| Reset | Allow up to 20 seconds for cleanup, then invalidate old work and wipe storage. Late responses cannot save or initiate cleanup. |

Settings shows unresolved cleanup. An ambiguous remote mutation can outlive
the client. A full reset erases durable evidence and only the running page can
remember outstanding requests. There is no exactly-once guarantee after a
crash or reset. Safety after expiry assumes the server honors lifetimes and
does not apply arbitrarily delayed requests.

Limits:

- If the server drops a registration early, Calino notices at the next renewal.
- Your own edits also come back as push messages and cause an extra sync.
- A registration whose expiry the server didn't confirm is listed for up to an hour.
- Resetting Calino removes the local record even if the server can't be reached.

## Desktop builds

The native commands use the Cargo feature `experimental-webdav-push`, enabled
in standard desktop builds. Without it the settings are hidden. The feature
is not enabled for any account until the user selects an ntfy provider and
turns push on.

`push.rs` uses its own HTTP client without cookies, redirects or a system proxy.
It accepts only the main window on the app's own origin, limits streams, frame
size and message rate, and remembers stopped streams so that a late start can't
revive one.

## Tests

No real accounts or subscriptions are needed.

```sh
pnpm test:focus src/features/desktop/push e2e/push.spec.ts e2e/push-storage.spec.ts e2e/desktop-push.spec.ts
node desktop/scripts/test-push-https.mjs
(cd desktop/src-tauri && cargo test --locked --features experimental-webdav-push)
```

The browser specs use a fake provider and mock DAV server. The desktop spec
simulates the Tauri bridge. The second command requires OpenSSL and runs the
native client against a temporary HTTPS server on 127.0.0.1.

### Safety test expectations

The three archived reviewer suites share the subscription fixture. Each test
starts on a fresh clock day so a reset deadline from another case cannot leak
into it. Restart within a case preserves the clock and the saved journal.

- Retry fixtures use HTTP 409 for a definitive refusal. A network error, 408,
  5xx, redirect or pending 202 can leave a mutation unresolved. A timeout ends
  the local wait after 15 seconds. Late replies are ignored and the hold lasts
  through expiry plus one minute, at least five minutes from DELETE intent.
  A second DELETE, even one returning 404, cannot settle the first.
- Lost-removal tests now assert a pause before re-registration. Other leases
  remain live until they expire. On the same DAV origin they can expire before
  renewal resumes, so the two-calendar case expects two fresh POSTs.
- Reset tests assert no discard or credential lookup for an orphaned late POST.
  The synthetic server expires that lease. The browser reset test expects one
  DELETE at a time. The ordering test advances the wall clock to make a retry
  due while keeping the original request within its transport timeout.
- The polling spec uses the Automatic sync setting in Sync. Push stays
  independent when automatic sync is Off.
