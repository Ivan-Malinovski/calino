# Desktop WebDAV Push groundwork (#382)

**No user feature is enabled.** No setting, startup path or provider currently
calls `subscribeDesktop`. The Tauri commands are registered but idle. Normal
refresh and JMAP push are unchanged.

The experimental entry point in `src/features/desktop/push/subscription.ts`
accepts one selected HTTPS CalDAV collection, an explicit HTTPS ntfy origin,
the existing account sync callback and a status callback. It returns an async
disposer. The native stream supports one registration at a time. Its isolated
HTTP client checks UnifiedPush version 1 and consumes bounded SSE frames.
The DAV client uses Basic auth with redirects disabled. Proxies, custom headers,
JMAP, webcal and cross-origin collections are excluded.

The [WebDAV Push draft](https://bitfireat.github.io/webdav-push/draft-bitfire-webdav-push-00.html)
and [RustiCal](https://github.com/lennart-k/rustical/tree/main/crates/dav_push/src)
inform the XML and registration handling. Cleanup accepts only the RustiCal
root route `/push_subscription/<id>` on the collection origin. The receiver
implements [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291.html) using
WebCrypto. Keys, endpoint and registration metadata live only in memory.
A lost process cannot explicitly unsubscribe. The client requests an hour
and renews at 80% of the shorter of the requested and returned lifetimes.
The server controls actual expiry.

## Before enabling

- Add an off-by-default device-only control for origin, collection and status.
  Keep provider and subscription data out of settings sync, exports and logs.
- Have the desktop main writer own the disposer in CalDAVProvider. Dispose
  before replacement, disable, removal, lock or handover. On writer loss the
  old session skips DELETE. Handle stale registrations and failed cleanup
  across restarts before offering persistent opt-in.
- Keep #381 polling independent. Verify the actual Tauri channel, capability
  probe, WebKit WebCrypto support and DAV registration against synthetic HTTPS
  services. The tests mock the transport boundary and use no live subscription.
- Add a passing Playwright flow for the visible controls and lifecycle. In the
  implementation sandbox, localhost listen and Chromium startup both returned
  EPERM, so there is no browser verification.
