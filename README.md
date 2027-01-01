# Calino

**A lightweight CalDAV calendar for the web.**

---

<div align="center">

[![Latest release](https://img.shields.io/github/v/release/Ivan-Malinovski/calino?style=flat-square&logo=android&logoColor=white&label=android)](https://github.com/Ivan-Malinovski/calino/releases/latest)
[![Docker Image](https://img.shields.io/badge/docker-ghcr.io%2Fcalino-2496ED?style=flat-square&logo=docker&logoColor=white)](https://ghcr.io/ivan-malinovski/calino)
[![License](https://img.shields.io/github/license/Ivan-Malinovski/calino?style=flat-square)](https://github.com/Ivan-Malinovski/calino/blob/main/LICENSE)
[![CalDAV](https://img.shields.io/badge/RFC%204791%20%2F%205459-CalDAV-blue?style=flat-square&logo=icalendar&logoColor=white)](https://datatracker.ietf.org/doc/html/rfc4791)
[![Made with Capacitor](https://img.shields.io/badge/android-Capacitor-119EFF?style=flat-square&logo=capacitor&logoColor=white)](https://capacitorjs.com/)

</div>

**Calino is a local-first, browser-based calendar client that connects to your calendar services.** No Calino account is required: the app is a static page, stores its working data locally, and syncs with the CalDAV/CardDAV or JMAP servers you configure. Optional webcal feeds, CORS proxies, AI photo extraction, online address search, map previews and links, and hosted fonts are separate network integrations.

If you've been looking for a beautiful, modern browser-based CalDAV calendar that doesn't come as part of a bloated suite, Calino has you covered.

**Try it now at [calino.io](https://calino.io)** — the hosted version, nothing to install. Prefer to run your own? Self-hosting instructions are below.

> **Active project:** Calino is under active development. New features and improvements ship regularly — please report bugs, they're more than welcome!

<img src="docs/screenshots/month-light-dark.webp" width="100%" alt="Calino's month view, split diagonally between the light and dark themes" />
(more screenshots at the bottom)

### JMAP

Calino also supports [JMAP](https://jmap.io/) for calendars and contacts. There is nothing to pick: type your server and credentials, and Calino detects whether it speaks JMAP or CalDAV (servers that offer both, such as Stalwart, use JMAP). Calendars, events, recurrence, reminders, attendees and invitations, free/busy, contacts, offline editing and live updates work the same as with CalDAV. Tasks and journals need a JMAP tasks capability, which Stalwart doesn't offer yet, so those stay CalDAV-only there. If you'd rather use CalDAV on a server that offers both, tick **Use CalDAV** under *Connection settings*. JMAP Calendars is still an Internet-Draft; Calino is verified against Stalwart, and other servers may differ. Details, limits and how to test are in [`docs/JMAP.md`](./docs/JMAP.md).

### CORS and proxy

Due to the browser-based nature of Calino, a web CalDAV/CardDAV/JMAP server must allow requests from your Calino origin with CORS headers. If that's not an option, you can use a proxy URL during setup; Calino provides `https://proxy.calino.io` as a convenience.

With a proxy, requests pass through the proxy operator, so use your own proxy or configure CORS directly when that matters. The hosted proxy sees connection metadata and request URLs, but is designed not to log credentials or calendar bodies. See [`docs/CORS_PROXY.md`](./docs/CORS_PROXY.md) for the hosted proxy's limits and self-hosting options.

### DAV behind an authentication gateway

Using Pangolin, Cloudflare Access, or a similar gateway in front of your server? See [`docs/AUTH_GATEWAY.md`](./docs/AUTH_GATEWAY.md) for the headers and CORS preflight setup.

## Android app

Like Calino in your browser? There's a native, standalone Android app too: [Ivan-Malinovski/calino-android](https://github.com/Ivan-Malinovski/calino-android). It's built from scratch in Kotlin and Jetpack Compose, with no WebView.

This repository also builds a Capacitor-wrapped Android app with OS-level reminders, background calendar mirroring, and optional BYOK AI photo extraction. The AI provider receives the image and prompt when you choose to use that feature. Find the latest APK in the [GitHub Releases page](https://github.com/Ivan-Malinovski/calino/releases).

## Desktop app

Calino also runs as a standalone desktop app on Windows and Linux, built with [Tauri](https://tauri.app) from the same web app. It syncs with CalDAV servers without needing CORS headers or a proxy and keeps running in the system tray so reminders still arrive. The calendar header includes the window controls and uses your theme and window effect. Each [GitHub Release](https://github.com/Ivan-Malinovski/calino/releases) includes installers, a portable Windows executable, an AppImage, `.deb` and `.rpm` packages. NixOS users can use the flake in `desktop/`. See [`desktop/README.md`](./desktop/README.md) for installation and development.

---

## Features

I have made it as close as possible, as to what I envision the perfect CalDAV non-enterprise calendar to be, according to my own tastes. I'm simply sharing it with the world. The design philosophy is to have sensible and automatic default settings, that adjust according to your browser and calendar, so that you can use it from any client, without needing further customization.

### Views
- **Month, Week, 3-day, Day, Agenda, Year**
- If there is not enough space for the view tabs, select the current view name to open the view menu.
- In **Week**, use the arrows next to **Today** to move one week. To move one day, put the pointer over the date range or press **Tab** to show the day arrows. On a touch screen, the day arrows stay visible.
- Click week numbers to jump straight to that week
- Click any date to see it in day view
- Drag events to move them, drag edges to resize
- Vertical split view for tall windows; month shares vertical space with day view and agenda

### Smart Input
- Type naturally: *"coffee with friends on wednesday, at 12-18"* → creates a 4-hour event on that Wednesday
- Press `Cmd/Ctrl+K` for the command palette — navigate, create events, sync, search, settings from the same textbox
- Smart detection: start typing and NLP parses dates, times, and durations
- **Experimental WebMCP** — opt-in browser AI tools for event search and preparing drafts for review. See [browser AI access](./docs/WEBMCP.md).

### Event locations
- Manual addresses, recent location suggestions, and Open in Maps work without an account or API key.
- Optional online address/business autocomplete: in **Settings → General → Online address search**, paste a free [Geoapify key](https://myprojects.geoapify.com/) and enable. The key is saved in local browser/app storage (not calendar sync or export). Geoapify receives the typed location query, API key and ordinary network metadata, not other event fields. See [Geoapify’s privacy policy](https://www.geoapify.com/privacy-policy/). The free plan currently offers 3,000 credits/day with no payment card and required attribution.
- After selecting an online result, Calino remembers its coordinates against the saved event and its exact displayed address on this device only. Click **Show map** in the event preview to load the map from [OpenFreeMap](https://openfreemap.org/); the tile service receives requests that reveal the displayed area and ordinary network metadata. See [OpenFreeMap’s privacy policy](https://openfreemap.org/privacy/). No geocoder calls are made for old events or passive calendar browsing. Existing non-recurring CalDAV events can also show a map of a valid GEO coordinate from their matching, current cached iCalendar resource, without a Geoapify key. Imported GEO is read-only and preserved on unrelated edits; changing LOCATION clears old GEO. Recurring/ambiguous/stale resources are not resolved. Typed locations with no locally resolved point still offer Open in Maps. Coordinates are not added to event data or synced. Disable lookup or clear the local map-location history in Settings.
- For web or self-hosted web builds, configure the key's allowed origin/referrer to match your Calino origin and permit browser CORS requests in Geoapify's console. Desktop and Capacitor may use different origins; verify your provider restrictions if lookup fails.

### Tasks (VTODO) + Journals (VJOURNAL)
- Full VTODO support with due dates, priorities, and completion status
- **Recurring tasks** — standards-only (`RRULE` + per-occurrence completion, no vendor properties), so they interoperate with Thunderbird and other CalDAV clients. See [`docs/RECURRING_TASKS.md`](./docs/RECURRING_TASKS.md) for the wire format and a per-client interop table
- Shows as checkboxes in month view, inline in week/day view
- **VJOURNAL support**, a rarity among CalDAV clients. Use it for daily logs, or deeper notes related to your events.

### Contacts (CardDAV)
- Detects address books on your server and surfaces your contacts
- Auto-enabled when contacts are found — no extra setup

### Time & Calendar
- Auto-detected local timezone with an optional secondary timezone display
- 12h/24h toggle
- Multiple calendars with custom colors
- Compact recurring events (no giant blocks cluttering your week)
- Event transparency (TRANSP) — see busy/free status
- Apple Travel Time support

### Search
- Full-text search across all event fields
- Filter by calendar, date range, event type
- Fuzzy matching with Fuse.js

### Categories
- Organize events with color-coded categories
- Auto-apply categories based on keywords in event titles
- Filter events by category in sidebar
- Categories sync via iCalendar CATEGORIES property (RFC 5545)

### Desktop Integration
- **PWA** — install as a native app. Offline caching is opt-in and requires a deployment that serves the service worker with `Service-Worker-Allowed: /`.
- **Desktop notifications** with customizable reminders
- Sync retry: failed CalDAV operations are automatically retried; manual retry button in sidebar

### Customization
- **Themes** — light, dark, or follow system. Custom themes can be added by dropping a `.css` file into `public/themes/` and rebuilding the app (themes are loaded at build time, not at runtime).
- Configurable first day of week, date format, default duration
- Show/hide week numbers, completed tasks
- Adjust calendar and category colors
- **Settings sync** (disabled by default) — sync your preferences (theme, first day of week, time format, etc.) across devices via CalDAV. Opt-in: only activates when you enable it in Settings → Sync. Uses a dedicated hidden calendar on your server. See [`docs/CALINOSETTINGSSYNC.md`](./docs/CALINOSETTINGSSYNC.md) for details.

### Mobile
- Swipe left/right to navigate between months/weeks/days
- Tasks and agenda work well on mobile
- Optimized mobile view

### Android app
An Android APK is published on the [GitHub Releases page](https://github.com/Ivan-Malinovski/calino/releases) — it is not distributed via Google Play. Because it is sideloaded, Android may ask you to allow installs from your browser or file manager.

For notification reminders to actually fire reliably, some phone makers (Xiaomi/MIUI especially, also Oppo, Realme, Honor, OnePlus, and others) aggressively kill background apps to save battery, which silently breaks scheduled reminders. Check [dontkillmyapp.com](https://dontkillmyapp.com/) for your device and set Calino's battery/power mode to "No restrictions" or equivalent.

### Security and privacy
- **Local-first storage.** Calendar data, settings, contacts, and credentials are stored in the browser/device storage. Large attachments, photos, and raw ICS data use IndexedDB.
- **Credential warning.** Calino obfuscates saved browser credentials with a key bundled with the app. By default, the `/setup` wizard encrypts deployment credentials with a password you choose.
- **No tracking analytics.** Calino does not include telemetry or analytics. Network requests can still go to the CalDAV/CardDAV servers, webcal feeds, configured proxy, optional address search, map/font services, and an AI provider when those features are used.
- **Serverless by design.** The hosted app has no Calino account database or application backend; your configured integrations still have their own operators and privacy policies.
- **Docker hardening.** The bundled production image uses Caddy with security headers and container hardening; see [`docs/DOCKER.md`](./docs/DOCKER.md).
- **Self-hosted account preloading.** Ship Calino with preconfigured CalDAV accounts protected by a master password. Generate the config via the browser-based `/setup` wizard — no Node.js required. See [`docs/SELF_HOSTED_CONFIG.md`](./docs/SELF_HOSTED_CONFIG.md)

### Limitations
- No enterprise features
- No server-side calendar sharing
- Invitations: over CalDAV, attendee details are stored in iCalendar data and can be emailed via a local `mailto:` invite. On JMAP accounts Calino asks the server to send invitations, updates and cancellations (verified between local Stalwart users; delivery to outside addresses depends on the server's mail setup). Calino has no screen for incoming invitations or replying to them yet

---

## Use Calino in several tabs

Open the same Calino site in two or more tabs or windows. You can show a
different date and view in each tab. Search for events or open a preview in
any tab. You can show or hide calendars in each tab. When you save a change,
the other tabs update automatically.

**To edit an event**, open the event or drag it to a new time. Calino moves
editing to that tab. Only one tab can save changes and sync at a time.
If you drop an ICS file in another tab, Calino asks for editing access before
it shows the import dialog. A wall display asks the editing tab to sync every
five minutes while the display is visible.

Select **?** in the message or the draft banner to see why editing stopped.
Select **?** again to hide the explanation.

If another tab has an open event or task form, select one of these options.

- Select **Highlight active tab**. Look for **◆ Calino** in the tab bar.
  Go to that tab to finish the edit.
- Select **Take over here**. The first tab keeps the draft in memory.
  Keep that tab open. This also keeps files that you added to the draft.
  To continue the draft, go back to it and select **Resume editing**.
  If the item changed, copy your text and download your files before you
  close the form. Open the latest version and apply your changes.
- Select **Cancel** to keep browsing.

If you edit a field in a preview, save your changes or close the preview
before you edit in another tab. If you select **Reset this device**, Calino
reloads all open tabs. Save your work before you reset the device.

If Calino is saving or syncing, wait for the operation to finish. Select
**Try again**. If a tab does not respond, open it and check for unsaved
changes before you close it.

Use HTTPS or localhost. The browser must support Web Locks and
BroadcastChannel. If the browser cannot coordinate the tabs, Calino shows
the waiting screen. Finish your work in the first tab and close it. The next
tab opens automatically.

Thanks to [SteffeyDev](https://github.com/SteffeyDev) for
[proposing automatic handover](https://github.com/Ivan-Malinovski/calino/issues/375#issuecomment-8253433352)
and sharing the [working prototype for live updates](https://github.com/SteffeyDev/calino/commit/f659d1d48dc6c600ff0c0dd12457942e9fde6954).

## Self-hosting quick start

```bash
pnpm install
pnpm dev
```

Open http://localhost:5173. The Vite dev server is intended for development; use the production build or Docker for a deployment.

## Docker

The fastest way to self-host. Pre-built multi-arch images (amd64 + arm64) are on GHCR:

```bash
docker run -d -p 8080:8080 ghcr.io/ivan-malinovski/calino:latest
```

> **Tip:** `:latest` and `:main` point to the latest stable release published from a version tag. Pin a version tag without the leading `v` (for example `:0.30.0`) when you need a fixed image.

Or clone and customize:

```bash
git clone https://github.com/Ivan-Malinovski/calino.git
cd calino
docker compose up -d
```

Calino runs at http://localhost:8080 by default.
To customize settings (site URL, offline support), create a `.env` file — see [`docs/DOCKER.md`](./docs/DOCKER.md) for full details.

For a single-user installation, open `/setup`. Select **Download Compose file**.
For shared or per-user installations, mount the separate JSON file at runtime.
See the [self-hosting guide](./docs/SELF_HOSTED_CONFIG.md) for the instructions.

### Wall displays and Glance

Open `/agenda?display=true` to show seven days of events without editing controls.
Use a read-only account on the calendar server. The URL does not change account permissions.
See the [dashboard instructions and Glance example](./docs/SELF_HOSTED_CONFIG.md#dashboard-view).

Encryption is the default. The optional [plaintext export](./docs/SELF_HOSTED_CONFIG.md#plaintext-credentials-for-unattended-displays)
requires a separate server setting. Anyone who can download that file can use the credentials.

## No-Docker

Calino is a static React app — host it anywhere that serves HTML/JS.

1. Build: `pnpm build`
2. Serve the `dist/` folder (make sure SPA fallback is configured — see below)

CalDAV account metadata, credentials, and settings live in the browser's `localStorage`; events, contacts, raw ICS documents, attachments, and contact photos use IndexedDB. There is no backend or central Calino application server.

For a private-network deployment that must connect directly to a plain-HTTP
CalDAV server, build with `CALINO_SELF_HOSTED=true pnpm build`. The DAV server
must allow the Calino origin through CORS. HTTP transmits credentials and
calendar data without encryption, and an HTTPS-hosted Calino may still be
blocked by the browser's mixed-content policy; see
[`docs/DOCKER.md`](./docs/DOCKER.md#content-security-policy).

**Config (in-app):** Click the gear icon or use `Cmd/Ctrl+K` → "Settings" → add your CalDAV server URL, username, and password.

**Site URL (for SEO / Open Graph cards):**

```bash
cp .env.example .env.local
# Edit .env.local and set VITE_SITE_URL=https://your-domain.com
pnpm build
```

`VITE_SITE_URL` is baked into `index.html` at build time and used for the canonical link, Open Graph / Twitter cards, and the JSON-LD structured-data block.

### Online Deployment

Calino is a Vite SPA. Any static host works as long as it rewrites all unknown paths to `/index.html` (so client-side routes like `/week` and `/day` resolve on refresh).

**GitHub Pages** — the repository workflow deploys the project site for the
upstream repository. For a fork, update the workflow's `VITE_SITE_URL` and
the Vite `base` path if you are deploying under a project subpath, enable
Settings → Pages → Source: **GitHub Actions**, then push to `main`. A custom
domain or a host that serves the app at `/` does not need a subpath base.

**Caddy** (example):
```caddy
yourcaldav.server.com {
    @cors method OPTIONS

    handle @cors {
        header {
            Access-Control-Allow-Origin "*" # or your selfhosted Calino instance URL
            Access-Control-Allow-Methods "GET, POST, PUT, DELETE, PROPFIND, PROPPATCH, REPORT, OPTIONS, MKCOL, MKCALENDAR, COPY, MOVE"
            Access-Control-Allow-Headers "Authorization, Content-Type, Depth, Prefer, If-None-Match, If-Match"
            Access-Control-Expose-Headers "ETag"
        }
        respond "" 204
    }

    header {
        Access-Control-Allow-Origin "*"
        Access-Control-Allow-Methods "GET, POST, PUT, DELETE, PROPFIND, PROPPATCH, REPORT, OPTIONS, MKCOL, MKCALENDAR, COPY, MOVE"
        Access-Control-Allow-Headers "Authorization, Content-Type, Depth, Prefer, If-None-Match, If-Match"
        Access-Control-Expose-Headers "ETag"
        -Server
    }

    reverse_proxy 192.168.1.1:89 # your caldav server IP and port
}
```

> **Tip:** Replace `*` with your Calino origin in production (e.g. `https://calendar.example.com`) to avoid letting arbitrary sites read your calendar.

**Service Worker / Offline Mode:** The service worker is disabled by default. To enable offline support, build with `CALINO_ENABLE_SW=true` and make sure the final host serves `/sw.js` with `Service-Worker-Allowed: /`. The service worker caches the app shell; CalDAV synchronization still needs network access. See [`docs/DOCKER.md`](./docs/DOCKER.md) for Docker setup.

### Supported Servers
- Baikal
- Nextcloud Calendar
- Radicale
- Any RFC 4791 compliant CalDAV server
- JMAP: Stalwart (tested); any server that implements JMAP Calendars should work, but the specification is still a draft

### CORS Headers

If adding headers to your CalDAV server:

```
Access-Control-Allow-Origin: <your-calino-origin>
Access-Control-Allow-Headers: Authorization, Content-Type, Depth, If-Match, If-None-Match
Access-Control-Allow-Methods: GET, PUT, POST, DELETE, PROPFIND, PROPPATCH, REPORT, OPTIONS, MKCOL, MKCALENDAR, COPY, MOVE
Access-Control-Expose-Headers: ETag, DAV, Allow
```

> **Tip:** If something isn't working, don't guess at which header is missing — open **Settings → Sync**, pick your account and press **Diagnose**. Calino probes the server check by check and tells you what to change. Note that browsers hide a server's `Access-Control-Allow-*` headers from JavaScript, so some verdicts are marked "inferred": they're deduced from how the server behaved rather than read off the wire. Exposing `DAV` and `Allow` (above) lets Calino read those two directly.

> **JMAP servers** need the same headers on their API endpoints, not just `/.well-known/jmap`; Stalwart answers CORS only on the latter unless **Use permissive CORS** is enabled (see [`docs/JMAP_TESTING.md`](./docs/JMAP_TESTING.md)). Allow `POST`, expose `WWW-Authenticate` and `Retry-After` as well, and note that live updates use `EventSource`, which can't send an `Authorization` header cross-origin; Calino reads the event stream with `fetch` instead.

> **Note:** `MKCOL`, `COPY`, and `MOVE` are required for settings sync (creating/moving the Calino settings collection). Omitting them still lets calendars load, but settings sync will fail.

> **Note:** `Access-Control-Expose-Headers: ETag` is optional but worth setting. Without it the browser hides the `ETag` your server returns on every write, and Calino has to spend an extra PROPFIND per write to recover it.

### Self-Hosting a CORS Proxy

If you can't add CORS headers to your CalDAV server, run a tiny proxy yourself. The easiest option is the bundled Docker proxy — enable it alongside Calino with a compose profile:

```bash
docker compose --profile proxy up -d
```

This pulls the published multi-architecture `calino-proxy` image (and falls
back to the local `proxy/` build context if it is unavailable). Then set the
**Proxy URL** in Calino settings to `http://<your-host>:8081`. It's a separate,
zero-dependency container that you can also run standalone or as a Cloudflare
Worker. See [`docs/CORS_PROXY.md`](./docs/CORS_PROXY.md) for all options.

For an internet-facing proxy, do not leave the defaults open: set both
`CALINO_PROXY_ALLOWED_ORIGINS` and `CALINO_PROXY_ALLOWED_TARGETS` to your
Calino origin and CalDAV host(s). Put the proxy behind HTTPS as well. These
restrictions reduce open-relay and SSRF risk; see [`docs/CORS_PROXY.md`](./docs/CORS_PROXY.md).

# Screenshots

## Mobile month and task view

<img src="docs/screenshots/mobile-month.webp" width="357" alt="Month view on a phone, with the agenda list below" />
<img src="docs/screenshots/mobile-tasks.webp" width="357" alt="Task list on a phone" />

## Desktop tasks and journal (the journal has markdown support!)

<img src="docs/screenshots/tasks.webp" width="100%" alt="Desktop task list grouped into overdue, this week and later" />
<img src="docs/screenshots/journal.webp" width="100%" alt="A journal entry with rendered markdown, in the dark theme" />

## Quickly create events through Natural Language Processing in the Command Palette (no AI)

<img src="docs/screenshots/command-palette.webp" width="634" alt="Command palette turning a typed sentence into an event" />


## Tech Stack

React 19 + TypeScript + Vite, Zustand v5, tsdav (CalDAV), CardDAV, JMAP (JSCalendar/JSContact), date-fns,
chrono-node, @dnd-kit, framer-motion, Fuse.js, ical.js, Vitest, and Playwright.

---

## Vibecoding disclaimer

Calino is largely vibecoded by Claude Opus 4.8, Opus 5 and ChatGPT 5.6 Sol and Luna.
Developed and tested against real calendar workflows, and has been used in real life for months. Issues may still arise; bug reports are very welcome.
But for good measure, keep backups of your calendars.

## License

MIT
