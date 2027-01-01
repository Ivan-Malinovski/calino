# WebDAV Push (#382)

Push refreshes a CalDAV account as soon as its server reports a change. It works
in an open browser tab and in experimental desktop builds. It is **off by
default**: choose an ntfy server and turn on each account under **Settings →
General → Push updates**. Calino has no default provider.

Nothing runs after you close Calino. There is no service worker, no browser
notification permission and no Android support.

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

If anything is missing, Settings says so and scheduled refresh continues.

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
normal sync of that account, and messages during a sync cause one more. A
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
- **If removal fails**, Settings lists the count and expiry and offers **Try
  again**, also for a deselected calendar of an account that stays on. Calino
  retries while it is open, after 1 minute at first and at most an hour apart.
- **If a removal gets no answer**, the address no longer counts as registered.
  Calino settles the removal before it registers that calendar again. Until then
  Settings shows the calendar as not registered, and scheduled refresh continues.
- **A reset** waits up to 20 seconds for removals. Answers that arrive later
  can't store anything. Calino removes a registration that is answered late only
  if the same tab is still the editing tab, no second reset followed and no newer
  registration could have its address. Otherwise it stays on the server until it
  expires. Calino asks for one hour, but the server decides.
- **Servers may use an address again.** Calino never sends a removal for an
  address that a newer registration uses or may be about to get, and waits for a
  removal already sent before it registers.
- **If credentials change elsewhere**, for example in a mounted config, the old
  registrations can't be removed with the new ones. They remain until they expire.
- **If a registration request gets no clear answer**, Calino waits for it to
  expire instead of sending another.

Limits:

- If the server drops a registration early, Calino notices at the next renewal.
- Your own edits also come back as push messages and cause an extra sync.
- A registration whose expiry the server didn't confirm is listed for up to an hour.
- Resetting Calino removes the local record even if the server can't be reached.

## Desktop builds

The native commands require the Cargo feature `experimental-webdav-push`, which
standard builds leave out. Without it the settings are hidden. Keep the gate until
the packaged app has passed a run with several accounts against real servers.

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
