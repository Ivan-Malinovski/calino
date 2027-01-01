# Desktop WebDAV Push experiment (#382)

**Dormant in standard builds.** The native Cargo feature
`experimental-webdav-push` is unset by default. Without it the native
capability check returns false, the controls stay hidden and stream commands
reject requests. The shell checks the main webview label and document origin
in addition to Tauri's IPC origin checks. The mini window, browser, display
view and readers cannot start a subscription.

In an experimental build, General settings offers an English-only control.
Choose one direct HTTPS CalDAV calendar, enter a separate trusted HTTPS
ntfy origin, then enable push for this session. Disable before replacing the
calendar or origin. Settings, registration metadata, endpoint and keys stay
in memory. The DAV server learns the random delivery address. The provider
sees delivery timing and encrypted payloads. Its isolated native client
uses no DAV auth, cookie jar, redirects or system proxy.

The main writer's CalDAV provider owns one session. A matching authenticated
invalidation schedules the normal account sync after any existing account
work. Further messages during that read request one trailing refresh. The
message supplies no URLs or sync tokens to the calendar client. Background
refresh (#381) and JMAP retain their independent schedules and controls.

The DAV client uses Basic auth with redirects disabled. Proxies, custom headers,
JMAP, webcal and cross-origin collections are excluded. The implementation
follows the [WebDAV Push draft](https://bitfireat.github.io/webdav-push/draft-bitfire-webdav-push-00.html),
[RustiCal](https://github.com/lennart-k/rustical/tree/main/crates/dav_push/src)
and [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html).

## Cleanup and expiry

The client requests one hour, renews at 80% of the shorter lifetime and
rejects expiry beyond the request plus one minute of clock skew. It stops
on ambiguous registration failure. It only deletes a validated
`/push_subscription/<id>` on the selected DAV origin. A changed registration
URL retires the previous resource. A failed removal is reported in Settings.

Disabling, locking, editing or removing the account, losing the selection
and unmounting revoke the session. A writer that has lost ownership skips
DELETE. Exit, reload, lost responses and failed removal can leave a server
registration until **server-controlled expiry**. There is no persisted
cleanup queue or automatic reactivation after restart.

## Synthetic verification

Run these from the repository root in an environment permitting loopback
and Chromium. No real accounts or subscriptions are needed.

```sh
node desktop/scripts/test-push-https.mjs
pnpm test:focus e2e/desktop-push.spec.ts
```

The first command requires OpenSSL and cached Rust dependencies. It runs
the ignored Rust test against a temporary HTTPS server bound to 127.0.0.1,
checks the UnifiedPush probe, SSE frames via an in-process Tauri channel
and absence of credentials or cookies. Only the test client trusts the
temporary certificate. The Playwright test simulates the bridge and DAV
responses. Vitest's provider test uses synthetic encrypted messages with
the real account sync callback and a fake calendar backend.

Keep the feature gated pending a passing browser flow and verification of
the actual Tauri webview channel, WebKit WebCrypto, DAV registration and
cleanup with isolated synthetic services. Neither harness exercises that
entire path.
