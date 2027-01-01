# Changelog

All notable changes to Calino will be documented in this file.

## [Unreleased]

### Added

- **[Push updates for CalDAV](https://github.com/Ivan-Malinovski/calino/blob/main/desktop/WEBDAV_PUSH.md).** If your server supports WebDAV Push, an open Calino tab can refresh as soon as a calendar changes. Push is off by default. Choose an ntfy server you trust and turn on each account under **Settings → General**. The server sees when changes happen, not what they are ([#382](https://github.com/Ivan-Malinovski/calino/issues/382)).

### Changed

- Visible browser tabs now refresh calendars every five minutes, as the desktop app does. Change the interval or turn it off under **Settings → General**.

- The Node CORS proxy forwards `OPTIONS` requests to the calendar server, except CORS preflights, and exposes the `DAV` header. Update `proxy/server.mjs` to use push through it.

## [0.47.0] - 2027-01-01

Happy 2027! With Calino’s **New Year Release**, you can keep today open in one tab while you plan next month in another.

### Added

- **[Several browser tabs, one editor](https://github.com/Ivan-Malinovski/calino#use-calino-in-several-tabs).** On HTTPS or localhost, supported browsers let you choose a date, view and calendars in each tab. Start editing and that tab automatically takes over saving and syncing. The others show your saved changes. If your browser cannot coordinate tabs, additional tabs wait until you close the active one. Thanks to [@SteffeyDev](https://github.com/SteffeyDev) for proposing automatic handover ([#375](https://github.com/Ivan-Malinovski/calino/issues/375)) and [demonstrating live updates](https://github.com/SteffeyDev/calino/commit/f659d1d48dc6c600ff0c0dd12457942e9fde6954).

- **Pause and resume drafts.** If another tab has an event or task draft, Calino asks before switching. **Take over here** pauses the draft, attachments included. Keep the original tab open to resume there. Reloading it discards the draft. An older draft can’t overwrite newer changes. Finish or close an inline preview edit before switching.

- **[Start Calino at sign-in](https://github.com/Ivan-Malinovski/calino/blob/main/desktop/README.md#start-calino-at-sign-in).** On Windows or a Linux desktop with XDG Autostart, opt in under **Settings → General → Startup**. Start in the tray (default) or open the calendar. Reminders run either way. Use `--minimized` for a one-off tray launch.

- **[Window effects](https://github.com/Ivan-Malinovski/calino/blob/main/desktop/README.md#window-effects).** Choose Mica or Acrylic on Windows 11 22H2 or later, or blur on compatible Wayland desktops. The main window and mini calendar have separate settings. Both default to solid and fall back to it on X11 or when effects are disabled. Thanks to [@enoversum](https://github.com/enoversum) for the startup and appearance suggestions ([#365](https://github.com/Ivan-Malinovski/calino/issues/365), [#369](https://github.com/Ivan-Malinovski/calino/issues/369)).

- **A seven-day agenda for wall displays and [Glance](https://github.com/Ivan-Malinovski/calino/blob/main/docs/SELF_HOSTED_CONFIG.md#add-calino-to-glance).** `/agenda?display=true` shows ongoing and upcoming events without editing controls. While visible, it checks CalDAV every five minutes and retries temporary failures. Sign-in checks and server permissions still apply, and queued edits can still sync. Thanks to [@seanlowe](https://github.com/seanlowe) for the request ([#374](https://github.com/Ivan-Malinovski/calino/issues/374)).

- **[Optional plaintext credentials for unattended displays](https://github.com/Ivan-Malinovski/calino/blob/main/docs/SELF_HOSTED_CONFIG.md#plaintext-credentials-for-unattended-displays).** Encryption remains the default. To skip the master password, confirm the plaintext export in `/setup`, mount `calino.config.json` with `"credentialMode": "plaintext"` and set `CALINO_ALLOW_PLAINTEXT_CREDENTIALS=true` in Docker. **Anyone with the file can use its passwords, authentication headers and private URLs.** Restrict downloads and use a dedicated read-only DAV account.

- **Optional week numbers in the desktop mini calendar.** The mini calendar and sidebar share a toggle in **Settings → Calendar** and the command palette. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#370](https://github.com/Ivan-Malinovski/calino/issues/370)).

### Changed

- Desktop window controls now sit in the draggable calendar header, with a separate bar in narrow windows. Close still sends Calino to the tray. The app and tray icons have rounded corners.

- In Week view, hover over the date range or press **Tab** to reveal the one-day arrows. They stay visible on touchscreens. The arrows beside **Today** still move a week.

### Fixed

- Repeating events from GNOME Calendar, Evolution or Outlook now show the whole series. If only the first occurrence appears, use **Settings → Data → Resync From Server**. Thanks to [@Claniel](https://github.com/Claniel) for the fix ([#368](https://github.com/Ivan-Malinovski/calino/pull/368)).

- You can again change the time of a whole series when its time zone is defined only in the calendar file. This failed in 0.46.1. Calino uses your device’s time zone when it cannot recognize the file’s time zone.

- Full weeks use Thursday’s ISO week number. Even with a Saturday or Sunday start, the last week of 2026 now shows 53, followed by 1.

- Dates stay under the right weekdays as you resize the sidebar.

- The web and desktop header no longer clips the last view tab. The compact menu includes **3-day** and, in Agenda, the sidebar toggle.

- A connected calendar’s **Settings** dialog now opens centered and restores keyboard focus when closed. Searching Settings for “rolling completion” points to the calendar’s right-click menu in the sidebar. Thanks to [@tmzhuang](https://github.com/tmzhuang) for the report ([#379](https://github.com/Ivan-Malinovski/calino/issues/379)).

## [0.46.1] - 2026-12-27

### Added

- Edit and delete entries in the desktop mini calendar. Click one in the list, or Edit right after adding it, to change the title, date, time, location or description. For a repeating entry you choose whether the change covers this one, this and the following, or all of them. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#363](https://github.com/Ivan-Malinovski/calino/issues/363), [#364](https://github.com/Ivan-Malinovski/calino/issues/364)).

- Choose which screen corner the desktop mini calendar opens in, under Settings → General. Not offered on Wayland without layer-shell, where the desktop places the window. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#362](https://github.com/Ivan-Malinovski/calino/issues/362)).

### Changed

- After adding something from the mini calendar, it jumps to the day it landed on and says which day that is. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#364](https://github.com/Ivan-Malinovski/calino/issues/364)).

### Fixed

- Changing the time of all events in a series from the event popup no longer shifts it by an hour across a daylight saving change.

- The event popup can move a one-day all-day event to another day.

- A moved occurrence of a series keeps its new time when you open or edit it, and changing the time of one occurrence of a repeating task keeps it on its own day.

- Changing the due date of a task that spans several days now works.

- Clearing the description or location of a single occurrence no longer brings the old text back.

- Resizing an event in the week or day view saves the new end time to the server. Before, the change stayed on the device. Events resized in an earlier version need to be resized again to reach the server. Thanks to [@BrinDeNuage](https://github.com/BrinDeNuage) for the report ([#360](https://github.com/Ivan-Malinovski/calino/issues/360)).

- Renaming or deleting a category, and applying auto-categorize rules to existing events, now updates the events on the server.

- Categories added by an auto-categorize rule are included when an event is saved to the server.

- Events from a JSON import into a synced calendar are now uploaded.

- Quick add reads dotted dates such as `26.12.` and `26. december`. Thanks to [@enoversum](https://github.com/enoversum) for the report ([#364](https://github.com/Ivan-Malinovski/calino/issues/364)).

- All-day events from quick add no longer land on the neighbouring day. East of London, one typed without a date in the mini calendar went to the day before the selected one. Thanks to [@enoversum](https://github.com/enoversum) for the report ([#364](https://github.com/Ivan-Malinovski/calino/issues/364)).

- A long event list in the mini calendar now scrolls on its own, with the sidebar's thin scrollbar, instead of scrolling the whole window. Thanks to [@enoversum](https://github.com/enoversum) for the report ([#361](https://github.com/Ivan-Malinovski/calino/issues/361)).

- An event that ends in another time zone than it starts in, such as a flight, now gets the right end time. Thanks to [@Claniel](https://github.com/Claniel) ([#366](https://github.com/Ivan-Malinovski/calino/pull/366)).

## [0.46.0] - 2026-12-24

### Added

- **Choose what to sync.** Pick individual calendars and address books when adding or editing a server. Unchecking one removes only the local copy. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#344](https://github.com/Ivan-Malinovski/calino/issues/344)).

- **Desktop shortcuts and a mini calendar.** Calino Desktop can bind one shortcut to show or hide the window and another to a small popup with the month, the next seven days and quick add. No keys are assigned by default. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#347](https://github.com/Ivan-Malinovski/calino/issues/347), [#348](https://github.com/Ivan-Malinovski/calino/issues/348)).

- More date formats, including `DD.MM.YYYY`. Thanks to [@enoversum](https://github.com/enoversum) for the request ([#349](https://github.com/Ivan-Malinovski/calino/issues/349)).

- Korean (한국어) translation. Thanks to [@laskaflask](https://github.com/laskaflask) ([#356](https://github.com/Ivan-Malinovski/calino/pull/356)).

### Changed

- The event preview shows dates in your chosen date format.

- Journal entries are marked with their calendar's color, and the journal remembers whether you chose Month or All. Thanks to [@riblet](https://github.com/riblet) for the request ([#341](https://github.com/Ivan-Malinovski/calino/issues/341), [#342](https://github.com/Ivan-Malinovski/calino/issues/342)).

- Settings text says “device” rather than “browser”, so it also fits the desktop and Android apps. Thanks to [@enoversum](https://github.com/enoversum) for the report ([#346](https://github.com/Ivan-Malinovski/calino/issues/346)).

- New tasks default to a due time of 09:00, or the hour you right-clicked in the day or week view, and that time is when they alert. Tasks added to the week as a whole, and all-day photo imports, stay date-only. Thanks to [@karan](https://github.com/karan) ([#354](https://github.com/Ivan-Malinovski/calino/pull/354)).

### Fixed

- The quick settings toggles keep their shape when a translation is long. Thanks to [@enoversum](https://github.com/enoversum) for the report ([#345](https://github.com/Ivan-Malinovski/calino/issues/345)).

- The time picker opens with the current time in view. Thanks to [@karan](https://github.com/karan) ([#350](https://github.com/Ivan-Malinovski/calino/pull/350)).

- Moving an event between Fastmail calendars no longer fails when Fastmail reports the event's ID as already in use. Thanks to [@karan](https://github.com/karan) ([#351](https://github.com/Ivan-Malinovski/calino/pull/351)).

- Chinese and Korean recurrence descriptions use singular wording for an interval of one. Thanks to [@laskaflask](https://github.com/laskaflask) ([#355](https://github.com/Ivan-Malinovski/calino/pull/355)).

- The German "view all" link has its arrow back, and the ICS import titles are fully translated. Thanks to [@JaroxCraft](https://github.com/JaroxCraft) ([#357](https://github.com/Ivan-Malinovski/calino/pull/357)).

- Birthdays and anniversaries can be entered without a year, or with only a month. Calino no longer fills in the current year, which showed an age of 0. Thanks to [@Passe-Sleeper](https://github.com/Passe-Sleeper) for the request ([#358](https://github.com/Ivan-Malinovski/calino/issues/358)).

- Month-only dates written by other apps are no longer dropped when you save a contact.

- Birthdays saved on an iPhone without a year no longer show as born in 1604.

- Dragging a task in the calendar now moves its due date too, so servers such as Nextcloud no longer reject the change. A task with a separate start date keeps the gap between start and due. Thanks to [@karan](https://github.com/karan) ([#353](https://github.com/Ivan-Malinovski/calino/pull/353)).

- **Tasks created in Calino notify on Android.** The due-time alarm used a form that Android CalDAV clients ignore on a task with no start time, and repeating tasks had none. Open tasks with a due time now get one that follows the due date, and older Calino alarms are rewritten on the next save. Date-only tasks still get no alarm, so nothing fires at midnight. Thanks to [@karan](https://github.com/karan) ([#354](https://github.com/Ivan-Malinovski/calino/pull/354)).

## [0.45.0] - 2026-12-19

### Meet Today

See your schedule, free time, tasks, journal and a preview of tomorrow in one place. Today **never replaces your startup view** unless you explicitly choose it on this device. Try it from the view bar, or turn it off under Settings → Calendar.

- **Follow your day.** See when to leave, track ongoing appointments, expand earlier events and set aside time for tasks. Right-click or long-press any card to customize Today.

- **25 illustrated landscapes** change with the light and seasons. Optional animations, local sunrise and sunset calculations and artwork inspired by visible events run on your device. Coordinates stay on that device.

- **Scheduling hours** let you choose weekday and weekend time ranges, include the full day or skip individual days. Overlap suggestions in the event editor are independent, opt-in for existing installations and never block saving.

### Added

- **What’s new** in Settings → About highlights recent changes. Upgrading users can try Today, dismiss the introductory card or hide the view entirely. Your existing view order is preserved and Today never becomes your startup view unless you explicitly choose it on this device.

- **Self-hosted updates** now offer a manual reload when a newer version is available, with recovery for missing views and safeguards for editors and pending offline changes.

- **Review offline sync conflicts from the sidebar.** Compare your changes with the server copy and choose which to keep, even for a task or event you deleted offline. If the server copy changes again during review, Calino asks you to review it again before overwriting it (#340).

- Cancel and reopen tasks, individual occurrences or whole series without deleting them (#311). Rolling calendars support whole-series cancellation only. Thanks to [@anonymousduplex943](https://github.com/anonymousduplex943) for the request.

- Deployments can hide or alias attendee suggestions in runtime configuration without rewriting typed addresses (#250). Thanks to [@caewa](https://github.com/caewa) for the request.

- **The day and week grids highlight half-hour slots.** Hovering an empty time slot highlights the 30 minutes under the pointer instead of the whole hour, and clicking or dragging there starts the new event at :00 or :30, as Google Calendar does.

### Changed

- Checking off a task now draws a checkmark with a quick burst of sparks. The effect respects reduced motion and never delays saving.

- Opening Calino in a second tab now shows a waiting screen instead of an error. Highlight the active tab to find it, or close it to continue automatically in the waiting tab.

- Navigate Settings search results with ↑ and ↓, then press Enter to open the selected setting. In Year view, use the arrow keys to move by day or week, with full date labels for screen readers.

- Sync conflict comparisons show localized dates and mark differing fields on both copies.

- **The Android app now requires Android 8.0 or later** (API 26), up from Android 7.0. The app now uses Capacitor 9 (#339).

- **Event and journal editors show linked items as compact chips.** Search for tasks and events on the same day when adding a link. The event editor also supports keyboard navigation for travel duration (#322).

- **For contributors:** The Playwright release runner builds the app once for browser shards and runs tests that need source modules separately. Pull requests now run focused Vitest and Chromium regression checks (#340).

### Fixed

- Add an event on an empty Agenda day or expand a free range to pick a date. Free ranges count both endpoints, and adding from an empty month uses the selected date instead of today.

- Store calendar events and contacts in IndexedDB to keep large accounts and offline edits across reloads (#336). Thanks to [@LennZone](https://github.com/LennZone) for the report.

- Settings sync works with Baïkal on PostgreSQL (#337). DAV diagnostics now warn if a test event or contact could not be removed. Thanks to [@LennZone](https://github.com/LennZone) for the report.

- Turning off notifications clears pending Android reminders.

- **Reminders no longer repeat after a sync re-parses them.** CalDAV assigns a new internal id to every alarm on each parse, so the saved “already shown” record never matched and the alert fired again on reload. Records are now keyed by the alarm’s offset and method, which survive a re-parse.

- **Notifications can be dismissed.** Reminder and other toasts now carry a close button, alongside the existing action and auto-dismiss.

Thanks to [@nrydanov](https://github.com/nrydanov) for the compact editors ([#322](https://github.com/Ivan-Malinovski/calino/pull/322)) and [@karan](https://github.com/karan) for half-hour slots and notification fixes ([#332](https://github.com/Ivan-Malinovski/calino/pull/332), [#333](https://github.com/Ivan-Malinovski/calino/pull/333)).

## [0.44.0] - 2026-12-14

### Calino on the desktop

**The big news in this release: Calino now runs as a desktop app on Windows and Linux.** [@haykh](https://github.com/haykh) built it and contributed it to the project ([#309](https://github.com/Ivan-Malinovski/calino/issues/309), [#326](https://github.com/Ivan-Malinovski/calino/pull/326)). Thank you!

- **No server, no proxy.** The desktop app talks to CalDAV and CardDAV servers directly, so they need no CORS headers.
- **Reminders keep arriving.** Closing the window keeps Calino running in the system tray.
- **At home on Windows 11.** The title bar follows your theme.
- **Downloads:** Windows installers and a portable executable, plus a Linux AppImage, `.deb` and `.rpm`, attached to this release shortly after it is published. NixOS users can use the flake in [`desktop/`](https://github.com/Ivan-Malinovski/calino/tree/main/desktop).

### Fixed

- **A new journal entry no longer disappears while sync is running.** Sync could take an entry that had not been sent to the server yet for one deleted there, closing the editor and discarding what had just been typed.

- **New events save to the server when the browser's time zone is UTC.** Saving failed before anything was sent, and the change stayed queued. This affected browsers set to UTC, including ones that report it for privacy, and `.ics` export of events stored in UTC.

- **Quick add no longer saves a task to a calendar that only holds events.** If the default calendar cannot take tasks, the task goes to the Offline Calendar and the confirmation says so. Thanks to [@anonymousduplex943](https://github.com/anonymousduplex943) for the report ([#310](https://github.com/Ivan-Malinovski/calino/issues/310)).

- **A long guest list no longer pushes the field for adding guests out of reach.** The field now sits above the list, the list scrolls on its own, and a guest you add is scrolled into view. Thanks to [@nrydanov](https://github.com/nrydanov).

- **Reloading the web app no longer repeats reminders you have already seen.** The browser forgot which reminders had fired, so every reload could show the last 12 hours of them again. Calino now remembers them, and a reminder you missed still arrives. Thanks to [@nrydanov](https://github.com/nrydanov).

- **Saving or completing a task no longer changes its time or time zone.** Completing an occurrence of a task stored without a time zone rewrote it as UTC, so a 9 PM task in Los Angeles showed as 5 AM elsewhere. Editing a task stored in another time zone could move it by the difference. Calino now keeps each task in the format it was stored in, and the editor shows the day you see it due. Thanks to [@karan](https://github.com/karan).

- **An edited occurrence of a repeating event no longer turns into the whole series after a sync.** If its popup was open while a sync brought the change back from the server, Delete acted on the series and offered to remove all of it.

- **A calendar color picked in Calino no longer reverts on the next sync.** Servers that reject or never store a calendar color used to reset it every time. A color changed by another client on the server is still picked up. Thanks to [@karan](https://github.com/karan).

- **Pinch zooms the month and day views on phones.** A two-finger pinch on a touchscreen only worked in week view; it now scales month rows and day hours too. Thanks to [@karan](https://github.com/karan).

- **Trackpad pinch zooms the calendar.** Pinching with two fingers on a Mac trackpad now zooms the month, week, and day views in Safari, which reports the gesture as WebKit gesture events instead of the ctrl+wheel that Chrome, Edge, and Firefox send. Month view scales its rows and scrolls once they no longer fit, including the adaptive Auto layout. Thanks to [@karan](https://github.com/karan).

- **Preloaded accounts work with servers that do not allow cross-origin requests.** A CalDAV account in `calino.config.json` can now carry a `proxyUrl`, which the web app uses to check and sync it; without one, servers such as Fastmail or Nextcloud never appeared. The `/setup` page now writes the proxy you tested into the generated config, and an explicit Fastmail principal URL is no longer shortened to a collection that lists no calendars. Thanks to [@karan](https://github.com/karan).

- **Resync accounts actually re-fetches every calendar.** Clicking Settings → Data → Resync accounts while a sync was already running cleared the change cursors, but that sync wrote the same cursors straight back, so the next pass logged `skipped, ctag unchanged` and anything it had missed stayed missing. The reset now waits for the in-flight sync to finish before clearing the cursors. Thanks to [@karan](https://github.com/karan).

- **The browser favicon and the SVG icon now use the current Calino icon** ([#309](https://github.com/Ivan-Malinovski/calino/issues/309)). `calino-icon.svg` (the tab-icon fallback, and the icon other builds such as desktop wrappers take from the repository) and `favicon-96x96.png` still showed the original design. Installed web apps refresh their cached icons on the next update. Thanks to [@haykh](https://github.com/haykh) for spotting it.

- **Docker images identify themselves as Calino** ([#301](https://github.com/Ivan-Malinovski/calino/issues/301)). The image inherited the OCI labels of its Caddy base image, so container managers listed it as Caddy and could not find Calino’s release notes. Both the app and proxy images now carry their own title, source, version and licence. Thanks to [@budbay](https://github.com/budbay) for the report.

- **Daily repeating tasks show on the day they are due.** A repeating task is filed under its due day, but its occurrences are generated from their start days. When a task’s start date was a day or more before its due date, the day lookup never reached the occurrence that belongs to that day, so today’s task went missing from month, week and day views. The lookup now accounts for the whole start-to-due span. Thanks to [@karan](https://github.com/karan).

- **A timed task lands on the day you see it due.** A daily task stored in `Etc/UTC` due 05:00 is due 21:00 the previous day in Los Angeles, but Calino filed it under its UTC day: the Tasks list said “Tomorrow” while showing today’s 9 pm time, and today’s cell in the calendar had no occurrence. Timed tasks are now bucketed by the home day; all-day dates stay literal. Thanks to [@karan](https://github.com/karan).

## [0.43.0] - 2026-11-26

Set an event’s time zone, choose how each calendar completes repeating tasks, and reorder or isolate calendars in the sidebar. Calino also adds attendee suggestions and Simplified Chinese. Self-hosted installs gain runtime configuration and subpath support, and this release improves interoperability with CalDAV, CardDAV, and JMAP servers.

### Added

- **Event time zone picker** ([#281](https://github.com/Ivan-Malinovski/calino/issues/281)). Use the globe beside the date and time fields to show the searchable Time zone picker when creating a timed event. Existing timed events show it below those fields. The times you type are in that zone, so an event planned for a trip can be entered in local time there, and a line below shows the same times in your home zone. Events from other clients open in their own zone, and changing the zone keeps the typed times. New events start in the home zone.

- **Reorder calendars in the sidebar** ([#291](https://github.com/Ivan-Malinovski/calino/pull/291)). Drag a calendar by the handle on the left of its row. The handle appears on hover or keyboard focus and stays visible on touch devices. The order survives reloads and calendar discovery, and newly discovered calendars are added at the end.

- **Show only one calendar** ([#267](https://github.com/Ivan-Malinovski/calino/pull/267)). Right-click a calendar and choose “Show only this calendar”, or Alt/Option-click its checkbox, to hide every other calendar. A “Show all” button in the Calendars header then restores the selection you had before, even after a reload. Thanks to [@networksaphyra](https://github.com/networksaphyra) for the feature.

- **Attendee suggestions** ([#248](https://github.com/Ivan-Malinovski/calino/issues/248), [#249](https://github.com/Ivan-Malinovski/calino/pull/249)). The attendee field suggests people as you type, drawn from your contacts, from the attendees and organizers of your events, and from the owners of calendars shared with you on CalDAV. People you meet often and recently rank first, your own addresses are never offered, and typing sends no requests. JMAP accounts are included. Thanks to [@caewa](https://github.com/caewa) for the feature.

- **Simplified Chinese** ([#239](https://github.com/Ivan-Malinovski/calino/pull/239)). Calino is now available in 简体中文, including the Android background-sync notifications and localized dates. Thanks to [@Wine90](https://github.com/Wine90) for the translation.

- **Runtime configuration for self-hosted Calino** ([#292](https://github.com/Ivan-Malinovski/calino/pull/292)). The prebuilt Docker image can read a mounted `calino.config.json`, so replacing the file takes effect on reload without rebuilding. The config endpoint is private by default and Calino handles sign-in in the app. Shared mode provisions accounts and feeds for everyone; per-user mode serves an encrypted config chosen by the verified sign-in identity. The single-user `/setup` wizard can export a ready-to-run `compose.yaml` where one password both signs in and unlocks the config. See [docs/SELF_HOSTED_CONFIG.md](docs/SELF_HOSTED_CONFIG.md). The idea came from [CalinoWCG](https://github.com/Ivan-Malinovski/calino/discussions/223).

- **Subpath deployments** ([#278](https://github.com/Ivan-Malinovski/calino/pull/278)). Set `CALINO_BASE_PATH` (for example `/cal/`) at build time to serve Calino below the site root. Vite assets, client-side routes, the PWA manifest, service-worker registration and in-app links now follow the configured base, and `VITE_SITE_URL` can include the same subpath for canonical and social metadata. The Docker image accepts the value as a build arg. Thanks to [@Alex1607](https://github.com/Alex1607) for the feature.

- **Radicale subscriptions appear in Calino** ([#237](https://github.com/Ivan-Malinovski/calino/issues/237), [#240](https://github.com/Ivan-Malinovski/calino/pull/240)). External feeds that Radicale holds as subscribed collections are now mirrored as read-only webcal subscriptions. They follow renames and feed-URL changes on the server and disappear when removed there. A feed you already subscribed to by hand is left alone.

- **Rolling completion for repeating tasks, per calendar** ([#244](https://github.com/Ivan-Malinovski/calino/issues/244)). A task list can complete repeats by moving the task to its next date and saving the finished one as its own task, the shape DAVx⁵/OpenTasks and Tasks.org can sync back. Turn it on from the calendar's **Settings** in the sidebar. When a list's tasks come from Tasks.org or OpenTasks, Calino asks once, right after you complete a repeat there; it never switches on its own. Lists keep the Thunderbird-compatible default otherwise.

### Changed

- **Month rows size to the window, once you turn Auto on.** With Events Before Rollup set to **Auto**, month weeks size to the window: on a short window every week stays visible without scrolling, on a medium one the current week opens first, and on a tall one busy weeks expand to list their events. The week holding keyboard focus gets the room, and a short window also tightens the top bar. Auto draws each event as a one-line chip, so pick a fixed limit if you want the full card with its time and location; the default stays at 3 events before “+N more”.

- **Unsaved event edits are kept** ([#247](https://github.com/Ivan-Malinovski/calino/pull/247)). With unsaved changes, a click outside the event editor or Escape now asks “Save your changes?” with Save, Discard and Keep editing, as the Android app does, instead of throwing the edit away. Close and Cancel still close without asking, and an unchanged event still closes at once. Thanks to [@caewa](https://github.com/caewa).

- **Faster on distant servers** ([#257](https://github.com/Ivan-Malinovski/calino/issues/257)). Calino reuses one connected CalDAV client per account instead of connecting again for every write, which removes several round trips per edit on high-latency connections.

- **Blocked feeds point at the proxy** ([#265](https://github.com/Ivan-Malinovski/calino/issues/265), [#266](https://github.com/Ivan-Malinovski/calino/pull/266)). When an .ics feed cannot be fetched at all and no proxy is set, the subscribe dialog opens the proxy field and explains that some hosts, such as Google Calendar, do not let browsers read their feeds directly. Thanks to [@Pwnion](https://github.com/Pwnion).

- **Clearer self-hosted diagnostics** ([#259](https://github.com/Ivan-Malinovski/calino/pull/259)). SabreDAV-based server roots (Davis, Baïkal, Nextcloud) no longer report false warnings, the ETag check reads a real event found through discovery, and the write test runs against one of the account's own calendars. Thanks to [@chrisf4lc0n](https://github.com/chrisf4lc0n).

- **New calendars carry both colour properties.** Creating a calendar now writes RFC 7986's `COLOR` alongside Apple's `calendar-color`, as updating one already did, so clients that prefer either property see the colour.

### Fixed

- **A missed recurring task goes overdue instead of skipping ahead** ([#275](https://github.com/Ivan-Malinovski/calino/issues/275)). When a repeating task's start or due date fell off its own pattern, for example a "monthly on the 15th" task whose due date another app moved to the 18th, Calino dropped that first date and showed the next slot on the pattern, so an unfinished task looked done and due next month. RFC 5545 counts that date as the first occurrence, and Calino now does too: the task stays on its real due date and turns overdue when it passes. Search opens the overdue task and skips occurrences already completed or cancelled. The calendar grid also keeps the first date when a repeating event starts off its pattern.

- **Task reminders reach other CalDAV clients** ([#277](https://github.com/Ivan-Malinovski/calino/pull/277)). A timed task created in Calino now writes a `VALARM` at its due time (absolute UTC trigger, `ACTION:DISPLAY`), so Apple Reminders and similar clients schedule a notification instead of only displaying the task. Existing alarms are preserved, and absolute triggers move with `DUE` when the task is edited. Alarms created by Calino are removed when a task is completed, loses its due time, or becomes recurring. Recurring and date-only tasks keep Calino's local due-date reminder. Thanks to [@Alex1607](https://github.com/Alex1607).

- **Server-side changes survive the next edit** ([#284](https://github.com/Ivan-Malinovski/calino/pull/284)). When a CalDAV server rewrites an event on save and returns no strong ETag, Calino reads the stored event back before the next edit, so properties the server added are no longer dropped. Moves between calendars do the same, and recurring events keep each occurrence's own `SEQUENCE`. Thanks to [@nrydanov](https://github.com/nrydanov).

- **Radicale setup recovers from discovery redirects** ([#271](https://github.com/Ivan-Malinovski/calino/issues/271), [#290](https://github.com/Ivan-Malinovski/calino/pull/290)). When the well-known redirect lands on Radicale's web interface and the browser blocks it, setup now retries the exact URL you entered, keeping its trailing slash, instead of stopping.

- **Shared Radicale calendars are writable again** ([#236](https://github.com/Ivan-Malinovski/calino/pull/236)). A calendar that grants only `write-content`, as Radicale does for calendars shared read-write, is no longer shown read-only or left out of the event form's calendar picker.

- **Read-only address books stay read-only** ([#253](https://github.com/Ivan-Malinovski/calino/pull/253)). An address book shared with read access only, such as a team directory, is no longer offered for new or edited contacts.

- **Invitations name you as the organizer** ([#242](https://github.com/Ivan-Malinovski/calino/pull/242), [#243](https://github.com/Ivan-Malinovski/calino/pull/243)). Saving an event with attendees and no organizer now names your account's calendar address, with your display name, as `ORGANIZER` on CalDAV and as the owner participant on JMAP, so the server knows who sends the invitations.

- **Categories with commas stay whole** ([#252](https://github.com/Ivan-Malinovski/calino/pull/252)). A category such as “R, D” is no longer split into two on load and written back that way for every client sharing the calendar.

- **Contact names import correctly** ([#280](https://github.com/Ivan-Malinovski/calino/pull/280)). Names and organizations with parameters, as Android and Outlook export them (`FN;CHARSET=UTF-8:`), and quoted-printable vCard 2.1 values are now read instead of saving the contact as “Unknown”. Thanks to [@jayhemnani9910](https://github.com/jayhemnani9910).

- **Apple contact fields and labels survive edits** ([#293](https://github.com/Ivan-Malinovski/calino/pull/293)). Calino reads grouped phone numbers, emails, addresses, and websites from Apple contacts and preserves their labels when saving. Thanks to [@jayhemnani9910](https://github.com/jayhemnani9910).

- **Quoted-printable contact details import correctly** ([#294](https://github.com/Ivan-Malinovski/calino/pull/294)). Older vCards retain characters, address fields, and notes that wrap across lines. Thanks to [@jayhemnani9910](https://github.com/jayhemnani9910).

- **Escaped commas and semicolons in contacts** ([#255](https://github.com/Ivan-Malinovski/calino/pull/255)). A contact named “Martin, Jean” no longer shows a backslash, and saving it no longer adds another escape on the server each time.

- **Double quotes in JMAP contacts** ([#254](https://github.com/Ivan-Malinovski/calino/issues/254)). A `"` in a vCard value is now an ordinary character, so the fields after it are no longer swallowed.

- **Completing a Tasks.org recurring task** ([#256](https://github.com/Ivan-Malinovski/calino/issues/256)). Ticking off an occurrence of a recurring task that has only `DUE;TZID` now keeps that timezone on the `DTSTART` Calino adds, so servers no longer reject the save. Thanks to [@Vlammuh](https://github.com/Vlammuh) for the report.

- **Dragging all-day events east of UTC** ([#245](https://github.com/Ivan-Malinovski/calino/issues/245), [#246](https://github.com/Ivan-Malinovski/calino/pull/246)). Moving an all-day event now shifts it by whole days, so a two-day drag no longer lands one day short after the next sync.

- **All-day events and tasks move onto week headers** ([#285](https://github.com/Ivan-Malinovski/calino/pull/285)). In week view you can drag them between day headers; a multi-day event moves from the part you grabbed, and a task's due date follows. Thanks to [@nrydanov](https://github.com/nrydanov).

- **Zero-duration events are visible** ([#286](https://github.com/Ivan-Malinovski/calino/pull/286)). Events with no end, or whose end equals their start, now show on the day and week timelines. Thanks to [@nrydanov](https://github.com/nrydanov).

- **Overlapping events stop resizing** ([#270](https://github.com/Ivan-Malinovski/calino/issues/270), [#289](https://github.com/Ivan-Malinovski/calino/pull/289)). Week-view cards no longer change width continuously at certain window sizes when their time text shrinks.

- **Long calendar lists in the journal** ([#272](https://github.com/Ivan-Malinovski/calino/issues/272), [#288](https://github.com/Ivan-Malinovski/calino/pull/288)). With many calendars, the journal's calendar picker scrolls within a bounded height and truncates long names, so the entry stays usable on desktop and mobile.

- **Unlocking without Web Crypto no longer freezes the page** ([#258](https://github.com/Ivan-Malinovski/calino/pull/258)). On plain-HTTP self-hosted instances, where browsers hide Web Crypto, key derivation now runs in background workers instead of blocking the page for up to 10 seconds in Firefox. Thanks to [@chrisf4lc0n](https://github.com/chrisf4lc0n).

- **The view title is reachable by voice control.** The month, day and agenda title button's accessible name now includes the visible title, and the month and year are separated by a real space.

- **Sidebar card shadows** are no longer clipped.

Thanks to [@brog-io](https://github.com/brog-io), [@madepass](https://github.com/madepass), [@ateebamateen21](https://github.com/ateebamateen21), [@GregoryLi360](https://github.com/GregoryLi360) and [@arustler](https://github.com/arustler) for reporting issues fixed in this release, and to [@karan](https://github.com/karan) for the groundwork and client fixtures for rolling recurring-task completion ([#260](https://github.com/Ivan-Malinovski/calino/pull/260)).

## [0.42.0] - 2026-11-03

This release adds a home timezone that Calino uses throughout the calendar, custom reminder times, improves month-view spacing and event-time visibility, and fixes several CalDAV sync problems.

### Added

- **Home timezone** ([#207](https://github.com/Ivan-Malinovski/calino/issues/207), [#230](https://github.com/Ivan-Malinovski/calino/pull/230)). Under Settings → General, choose a timezone to use for the calendar clock, today, new timed events, drag-and-drop, and events without their own timezone. Leave it unset to follow your device. Events with their own timezone keep it, all-day dates stay unchanged, and reminders still fire at the correct instant. The picker is searchable, and week and day views label the chosen zone. Thanks to [@sllrs](https://github.com/sllrs) for the feature.

- **Custom reminders** ([#234](https://github.com/Ivan-Malinovski/calino/pull/234)). The event reminder picker now offers a “4 hours before” preset and a “Custom…” option that takes a whole number of minutes, hours, days or weeks, up to 4 weeks. Settings → Calendar has the same custom option for the default reminder. Thanks to [@rlopardo](https://github.com/rlopardo) for the feature.

### Changed

- **Past weeks in month view fit their content.** Quiet past weeks give more room to the weeks still ahead, while a height limit keeps a quiet month balanced.

- **Event times stay readable.** Long locations give up space before the time, so event cards keep the full time visible.

### Fixed

- **Server edits appear on incremental sync** ([#226](https://github.com/Ivan-Malinovski/calino/issues/226)). Fetching a changed CalDAV resource now bypasses the browser cache, preventing stale event data from being saved with a newer sync token.

- **Apple events with travel time stay visible** ([#227](https://github.com/Ivan-Malinovski/calino/issues/227)). Travel durations written by iOS with an explicit duration type no longer cause the whole event to fail to load.

- **One unreadable CalDAV resource no longer holds back the calendar** ([#228](https://github.com/Ivan-Malinovski/calino/issues/228)). Deletions elsewhere still reconcile, cached events from the unreadable resource are preserved, and the resource is retried. A notice identifies unreadable resources without repeating every sync, and Android background sync keeps refreshing the readable resources too.

- **“This and following” edits sync correctly** ([#229](https://github.com/Ivan-Malinovski/calino/issues/229)). Splitting a recurring series now writes the new series to its own CalDAV resource after updating the original, avoiding server rejection of a resource containing two event identities.

Thanks to [@zxzxzx258](https://github.com/zxzxzx258) and [@robinmaypanpan](https://github.com/robinmaypanpan) for reporting the sync issues.

**Full Changelog**: https://github.com/Ivan-Malinovski/calino/compare/v0.41.0...v0.42.0

## [0.41.0] - 2026-10-22

This release adds configurable event styles based on categories and gives overlapping events more room in week and day view. It also fixes birthdays and anniversaries that have no year, so they stay visible and survive contact edits.

### Added

- **Style by category.** Under Settings → Appearance, choose how events with matching categories look. The six styles are a grey pencil treatment, a hand-drawn outline, a dashed border, diagonal texture, a marker underline, and a strike through. Each rule has its own categories, accent colour, lettering and enabled state. Matching ignores case; rules combine, and the lower rule wins when two rules change the same property. Rules save automatically and sync with your settings.

- **Category styles work out of the box.** Events tagged **important** get a red hand-drawn outline around the title. **not confirmed**, **unconfirmed**, **tentative** and **maybe** get a diagonal texture. An event with both kinds of category gets both styles. Handwritten lettering is optional, and the outline leaves the time clear, including in wide agenda rows.

- **Demo categories.** The sample calendar now demonstrates the default styles, a combination of styles, and categories for the optional focus, deadline and draft presets.

### Changed

- **More room for overlapping events.** In week and day view, staggered events can share a column when a later card only covers empty space below the earlier card’s information. A small inset keeps the earlier card’s edge visible. Cards whose information would overlap stay side by side, and cards can expand into neighbouring lanes when those lanes are free. The layout uses rendered content height and adjusts to changes in lettering and zoom.

### Fixed

- **Birthdays and anniversaries without a year** ([#225](https://github.com/Ivan-Malinovski/calino/issues/225)). Contacts using vCard dates such as `BDAY:--0218` or `ANNIVERSARY:--02-18` now show their dates without an invented year or age, and keep those dates when you edit another field. They can also be added to the calendar as annual events; a yearless February 29 starts in the next leap year. Thanks to [@skrtskrt-ed](https://github.com/skrtskrt-ed) for reporting the issue.

**Full Changelog**: https://github.com/Ivan-Malinovski/calino/compare/v0.40.0...v0.41.0

## [0.40.0] - 2026-10-19

This release adds manual task ordering, a tag filter for contacts, and a "Resync From Server" action. It also makes dates in the task and event editors follow your date format setting, and fixes a handful of smaller problems in month and week view, menus and diagnostics.

### Added

- **Manual task order** ([#215](https://github.com/Ivan-Malinovski/calino/issues/215)). Tasks synced from Apple Reminders, Nextcloud Tasks or tasks.org carry a manual order in `X-APPLE-SORT-ORDER`. Calino now reads it, keeps it when you edit or complete a task, and uses it to order tasks within a day, a task group and a set of subtasks. It never moves a task to another day, and tasks without a value keep their current order. You can reorder tasks in the Tasks view and the agenda by dropping one on the top or bottom edge of another (a drop on the middle still makes a subtask), and every task menu gains **Move up** and **Move down**. Week and month day lists sort timed tasks by time, then by manual order. Thanks to [@vilewired](https://github.com/vilewired) for [#216](https://github.com/Ivan-Malinovski/calino/pull/216) and [#218](https://github.com/Ivan-Malinovski/calino/pull/218).
- **Tag filter for contacts** ([#206](https://github.com/Ivan-Malinovski/calino/issues/206)). The contact list has a row of tag chips above it, so you no longer have to open a contact to filter by one of its tags. You can turn on several tags at once, and a contact shows if it has any of them. The row fades at an edge with hidden chips and can be dragged with the mouse. With more than six tags it becomes a dropdown with a checkbox and a count per tag, an **All tags** row, and a clear button.
- **Resync From Server** ([#208](https://github.com/Ivan-Malinovski/calino/issues/208)). Settings → Data has a new action that refetches every calendar and address book from the server, without resetting Calino. Accounts, credentials and settings are kept, so there is no need to re-create app passwords to pick up changes made on the server.
- **Task cards take their calendar's colour.** Task cards in the week and day grid and task pills in the month grid and all-day header now carry a light wash of their calendar's colour, weaker than an event's, so tasks stay distinguishable. Dot mode is unchanged. Thanks to [@vilewired](https://github.com/vilewired) ([#214](https://github.com/Ivan-Malinovski/calino/pull/214)).

### Changed

- **Date fields follow your date format** ([#220](https://github.com/Ivan-Malinovski/calino/issues/220)). The task and event editors showed dates in the browser's locale, such as 10/17/2026, even with DD/MM/YYYY selected. The task start and due dates, the event start and end dates, the recurrence end date, contact birthdays and anniversaries, and the command palette date filter now type and display in the configured format. A calendar button next to each opens the date picker, which now opens under its field, and the mouse wheel steps the date a day at a time again.
- **Overdue timed tasks** ([#213](https://github.com/Ivan-Malinovski/calino/pull/213)). A task due today at a time that has already passed now counts as overdue, instead of staying under Today until the day ends. A task with only a date stays under Today for the whole day. Thanks to [@vilewired](https://github.com/vilewired).

### Fixed

- **Per-event colours from Nextcloud now show** ([#205](https://github.com/Ivan-Malinovski/calino/issues/205)). Calino now reads the `COLOR` property (CSS colour names and hex values), so an event coloured on the server keeps that colour instead of falling back to its category or calendar colour. The property is display-only and is kept untouched when you edit.
- **No false ETag warning in Diagnose** ([#212](https://github.com/Ivan-Malinovski/calino/issues/212)). When you connect at a server root, the ETag check read the user's principal collection, which Radicale answers with 403, and warned that ETags were not readable. It now probes a real resource and reports "unknown" rather than a warning when the probe is refused.
- **The "sometime this week" button in month view is easier to press.** The week cell shrank slightly while pressed, which moved the button away from the pointer in tall rows, so a press near its top edge jumped to the week view instead of opening the list.
- **The time column line in week view now runs the whole day.** Its right border ended at the first screenful, so the hours you scrolled to had no line.
- **Context menus stay open when you right-click while one is open.** The new menu flashed open and shut because the old one's pending close still fired.
- **Moving a task to the top of the list no longer writes a sort order of 0 or below.** Some other apps treat 0 as unset or accept only positive numbers. Values another client already wrote are left alone.
- **Reordering tasks no longer replays the drop animation or leaves extra space in the Tasks list.**

## [0.39.1] - 2026-10-07

**A heads-up: I'm going on vacation for two weeks, so don't expect any updates or replies to issues until I'm back.**

This is a small follow-up to 0.39.0. It lets you export or delete the events of a single calendar from Data settings, and brings the dependencies up to date.

### Added

- **Per-calendar export and delete** ([#204](https://github.com/Ivan-Malinovski/calino/issues/204)). Under Data settings you can now export all calendars (the default) or just one as `.ics`, and scope **Delete Local Events** to a single calendar. A new **Delete All Events From a Calendar** row removes every item in a chosen calendar, on the CalDAV server too, behind a type-the-name confirmation. Local copies are only dropped once the server confirms, so a failure stays visible and can be retried.

### Changed

- **Clearer data actions.** **Delete Local Events** now says plainly that server events are untouched and may reappear on the next sync, and **Reset Calino** says it only clears this device and never touches servers (events that exist only locally are lost). Action button labels stay on one line, and picker rows stack so long descriptions are no longer squashed.
- **WebMCP setting renamed** to "Browser AI Access (WebMCP, experimental)".
- **Dependencies updated**, including React 19.3, Vite 8.3, framer-motion 14, and the Capacitor 8.5 core and plugins used by the Android app. No change in behavior is intended.

## [0.39.0] - 2026-10-06

**A heads-up: I'm going on vacation for two weeks, so don't expect any updates or replies to issues until I'm back.**

This release adds JMAP support for calendars and contacts. **JMAP testing has been very limited**, so expect rough edges. If you use a JMAP server, I'd love to hear how it goes, good or bad, in the [issues](https://github.com/Ivan-Malinovski/calino/issues).

It also brings support for the iCalendar CONCEPT property, translated notifications and interface text, and a redesigned contact editor.

### Added

- **JMAP support** ([#15](https://github.com/Ivan-Malinovski/calino/issues/15)). Calino now syncs calendars and contacts over JMAP (JSCalendar and JSContact) as well as CalDAV and CardDAV. There is nothing to choose: when you connect, Calino detects which protocol the server speaks, and servers that offer both use JMAP. Everything else works as it does for CalDAV, including recurring events, attendees, reminders, free/busy and live updates. Tick **Use CalDAV** under Connection settings if you prefer CalDAV on a server that offers both. See `docs/JMAP.md`.
- **Diagnose understands JMAP.** For a JMAP account it checks the session, the API endpoint, calendars, contacts and live updates, and can run a write test. Checks now have plainer names, a page that blocks the connection (an `http://` server from an https page, or the Content Security Policy) is reported first, and the summary says whether the problem is the page, the credentials or the server. A rejected password skips the remaining checks instead of listing them all as failures.
- **CONCEPT property** ([#174](https://github.com/Ivan-Malinovski/calino/issues/174)). Events, tasks and journals now keep the iCalendar `CONCEPT` property (RFC 9253), so these URIs survive a save instead of being dropped or escaped. Thanks to [@al-franco-data](https://github.com/al-franco-data), whose work this is based on.

### Changed

- **Redesigned contact editor.** The new and edit contact form has a pinned header and footer, a scrolling body, and spaced sections, matching the other modals. Fields no longer run together, the note and XML boxes are no longer squashed, and it works on phone-sized screens.
- **More of the interface is translated.** Notifications, labels, buttons, placeholders, dialogs and error messages now follow your language (Danish, German, Spanish, French, Italian and Dutch), and some notifications that showed raw keys now read properly.
- **CORS proxy.** The proxy now exposes `WWW-Authenticate` and `Retry-After`, allows `X-Follow-Redirects`, and no longer cuts live-update streams short, so JMAP works through it. If you run your own Cloudflare Worker from `docs/CORS_PROXY.md`, update it to the current version.

## [0.38.0] - 2026-10-05

This release brings "Sometime this week" tasks to month view, adds Markdown
in descriptions and notes, and connects task reminders and the overdue badge.
It also includes the native Android app at 0.11.0, with week tasks, Danish and
German, and smoother navigation between views.

### Added

- **"Sometime this week" tasks in month view.** Each week has a count badge
  in the gutter. Click it to see the week's tasks, tick one off, or add a new
  one without choosing a day. Drag a task from the list onto a day to schedule
  it, or drag a day task back into the gutter to give it the whole week.
  The badge is available even when week numbers are hidden.
- **Markdown in event descriptions and task notes**
  ([#197](https://github.com/Ivan-Malinovski/calino/pull/197)). Formatting,
  lists and links now render in previews and task tooltips. Self-hosted
  installations can also configure links into other apps, such as Obsidian,
  to open from descriptions and notes
  ([#198](https://github.com/Ivan-Malinovski/calino/pull/198)). Thanks to
  [@nrydanov](https://github.com/nrydanov) for both changes.
- **Calendar names in task lists**
  ([#195](https://github.com/Ivan-Malinovski/calino/pull/195)). The Tasks view
  and sidebar can show which calendar each task belongs to, with options on
  the Tasks page in Settings. Thanks to
  [@karamanliev](https://github.com/karamanliev).
- **Experimental browser AI access.** Settings → Data has an opt-in WebMCP
  integration for compatible browser agents. An agent can search events, open
  an event, or prepare a draft for you to review and save. Access is off by
  default and can be turned off again in Settings.

### Changed

- **Task settings live in one place.** "Hide Completed Tasks", "Task Due Date
  Reminders" and "Overdue Task Badge" moved to the Tasks page in Settings.

### Fixed

- **"Task Due Date Reminders" and "Overdue Task Badge" now do something.** Both
  switches have been in Settings for a while without being connected to
  anything. With reminders on, a task notifies when it falls due: at its due
  time, or at 9:00 for a task that only has a date. With the badge on, the app
  icon shows how many open tasks are overdue, using the browser's app badge on
  the web and a quiet standing notification on Android.
- **Contacts now sync from CardDAV servers that use different XML
  prefixes, such as Radicale** ([#173](https://github.com/Ivan-Malinovski/calino/issues/173)).
  Responses were matched on hardcoded `D:`/`C:` prefixes, so a server that
  binds `DAV:` to the default namespace (or carddav to `CR:`) produced no
  contacts and no sync token, and every sync re-fetched the whole address
  book. Responses are now parsed by namespace. The same fix makes Radicale
  address books report as writable and read their vCard versions correctly.
  Incremental sync also never worked on any server, because reading a
  nonexistent `DAV:sync-token` response header threw and was reported as an
  invalidated token. It now works, so a sync downloads only the contacts that
  changed, applies deletions, and fetches large address books in batches.
  Calino also no longer downloads a whole address book on every page load just
  to check whether contacts exist.
  Thanks to [@SNNU-Lisiyu](https://github.com/SNNU-Lisiyu), whose fix this is
  based on.
- **Recurring all-day events whose source year is before 1000 no longer break
  the calendar** ([#175](https://github.com/Ivan-Malinovski/calino/issues/175)).
  An all-day date such as `00010827` (a historic birthday, say) was read back
  as `1-08-27`, which the calendar layout couldn't parse. Years are now
  zero-padded to four digits. Thanks to
  [@tionis](https://github.com/tionis), whose fix this is based on.
- **Monthly recurrence can use the actual last day of the month**
  ([#193](https://github.com/Ivan-Malinovski/calino/pull/193)). Choosing the
  last day now follows February and 30-day months too, instead of always
  repeating on the original date. Thanks to
  [@karamanliev](https://github.com/karamanliev).
- Today's date stays highlighted when you hover it in month view
  ([#196](https://github.com/Ivan-Malinovski/calino/pull/196)). Thanks to
  [@nrydanov](https://github.com/nrydanov).
- Event card times shrink to fit before being cut off on narrow cards.
- Delete and undo notifications now name the kind of item, so deleting a
  task or journal no longer calls it an event.

### Native Android app

This release also attaches `calino-android-0.11.0.apk`, the latest phone build
of the native Android app from
[calino-android](https://github.com/Ivan-Malinovski/calino-android/releases/tag/v0.11.0).
I'd like you to try it if you haven't yet. If something doesn't work as you
expect, please let me know over at the
[calino-android issues](https://github.com/Ivan-Malinovski/calino-android/issues)
page, and if you like it, a star on the repo would be much appreciated.

Since `calino-android-0.9.0.apk` attached to 0.35.0, the native app has gained:

- **"Sometime this week" tasks** in the 1-, 3- and 7-day Range views, with a
  badge and popover, quick-add, and dragging between the week and a day. You
  can also reopen a completed task from the Tasks page.
- **Danish and German** in the phone and watch apps, including editors,
  reminders and widgets. Choose the app's language in Android settings.
- **Multi-day timed events in the Range header**, spanning the days they
  cover while keeping their original times.
- **Year and Agenda transitions that follow your finger**, a shared day
  sidebar for Month and Year in wide landscape layouts, and a setting for
  edge swipes.
- A calendar picker for new tasks, a simpler Range header, and fixes for
  quick day and week swipes, week-task popup dimming and multi-day layout.

It needs Android 12 or newer. The other APK, `calino-v0.38.0.apk`, is the
regular Calino app.

## [0.36.0] - 2026-09-30

This release adds a "Sometime this week" bar to the week view for tasks that
aren't tied to a particular day. It's a new idea and I'd really like your
feedback on it: does it fit how you plan your week, and what feels off?

### Added

- **A "Sometime this week" bar in week view.** Tasks whose start-to-due range
  spans three or more days now show as checkbox pills in a bar below the week
  grid, instead of sitting under their due day. Untimed single-day tasks move
  from the bottom footer into the day headers alongside all-day events.
- **Start date and quick-add for week tasks.** The task form has an optional
  start date and a "This week" preset, with a hint showing the resulting
  range. The "+" in the bar reveals an inline field: Enter adds a task for the
  whole week, and "…" opens the full form already set to the week. Right-click
  a pill for the task menu.
- **Drag tasks between the week grid and the "Sometime this week" bar.**
  Drag a pill from the bar onto a day header to make it an all-day task on
  that day, or onto a time slot to give it that day and time, snapped to the
  quarter hour. Drag a task from the grid onto the bar to turn it into a
  task for the whole week.

### Changed

- Task pills in month view, day headers and the week bar share one compact
  geometry, the height of an event, with round tickboxes.
- The README now points to the standalone native Android app, and the auth
  gateway setup guide has moved out of the README.

### Fixed

- **Giving an all-day event a time in the quick preview makes it a timed
  event** ([#190](https://github.com/Ivan-Malinovski/calino/issues/190)).
  Setting a start or end time from the preview popup used to leave the event
  flagged all-day, so it kept showing as "All day" until you unticked the box
  in the full editor. It now becomes a timed event with the default duration,
  and "this occurrence" or "this and future" edits of a recurring all-day
  event respect the change.
- Pressing Enter in a time field of the quick preview now saves the time you
  typed instead of the previous one.

## [0.35.0] - 2026-09-30

This release adds Spanish, French, Italian and Dutch, a search bar in
Settings, and a round of month view, reminder and CalDAV fixes. It also
attaches the native Android app, which I'd like you to try.

### Added

- **Spanish, French, Italian, and Dutch interface translations.** These
  languages are available in the language setting and use localized date
  names; Android shortcuts are localized as well.
- **Settings search.** A search field at the top of Settings finds any
  setting by name, and each section heading now matches the page you land on.

### Changed

- Reminder notifications now show which day the event is on.

### Fixed

- **The configured default view is respected**
  ([#183](https://github.com/Ivan-Malinovski/calino/pull/183)). Opening the
  app root or tapping the header's home button now goes to the view you chose
  as your default. Thanks to [@gbPagano](https://github.com/gbPagano).
- Events that end at midnight stay on their start day instead of spilling
  onto the next one.
- In month view, the title of an event spanning several days is no longer
  hidden under the next day's cell, and a very long title is cut off with an
  ellipsis at the end of its week's run instead of running over other events.
- Patching a CalDAV event no longer sends a conflicting duration alongside its
  end time.

### Native Android app

This release also attaches `calino-android-0.9.0.apk`, the current build of the
native Android app from
[calino-android](https://github.com/Ivan-Malinovski/calino-android). I feel
the native app is now in a pretty good state, and it is definitely worth
trying over the old Android app. If you run into any issues, please let me
know over at the [calino-android](https://github.com/Ivan-Malinovski/calino-android/issues)
repo, and if you like it, a star on the repo would be much appreciated.

Since `calino-android-0.5.0.apk` in the last release, the native app has gained:

- **Year view**, background sync, and a menu pill for moving between views,
  with a setting to choose which views it offers.
- **Invitations and RSVP** (Accept, Maybe, Decline) on CalDAV servers that
  support scheduling, and sync problems that surface on their own with a
  redesigned queued-changes card.
- **Event attachments and time zones**, a redesigned search sheet,
  Agenda as the opening view, Settings search, device-only reminders for
  read-only events, and Calino's own date and time pickers with slide-to-edit
  times.
- A New task launcher shortcut, task details that match event details, and
  many CalDAV, task and month view fixes.

It needs Android 12 or newer. The other APK, `calino-v0.35.0.apk`, is the
regular Calino app.

## [0.34.0] - 2026-09-23

This release makes adding an account friendlier, adds support for DAV servers
behind authentication gateways, and turns on the Font Size setting.

### Added

- **Font Size setting**
  ([#184](https://github.com/Ivan-Malinovski/calino/issues/184)). Settings →
  Appearance → Font Size now works, with Small, Default, Large and Extra
  large. Text scales across the app while the layout stays put, and your
  choice is remembered.
- **DAV servers behind an authentication gateway.** Each account can now
  send custom HTTP headers, such as the access tokens that Pangolin or
  Cloudflare Access require. The self-hosted `/setup` generator has the same
  fields and encrypts each header value. See the README for how to set up the
  gateway.

### Changed

- **Redesigned onboarding and account setup**
  ([#182](https://github.com/Ivan-Malinovski/calino/issues/182)). "Connect
  CalDAV account" is now the main action on the welcome screen, and the data
  privacy explanation is a short intro with a "How?" toggle. The Add CalDAV
  account dialog and `/setup` ask for display name, server URL, then username
  and password side by side. Proxy and custom headers are grouped under one
  collapsible **Connection settings** section.
- **A failed connection suggests a fix.** When connecting fails, the error
  links to diagnostics and suggests a next step: setting up (or checking) a
  proxy for CORS or network errors, adding a header for a 403 from a
  gateway, or rechecking the password after a 401.

### Native Android app

This release also attaches `calino-android-0.5.0.apk`, the current build of
the native Android app from
[calino-android](https://github.com/Ivan-Malinovski/calino-android). It's still
early, but it should be usable if you want an app that feels more fluid and
native on Android.

The other APK, `calino-v0.34.0.apk`, is the regular Calino app.

## [0.33.8] - 2026-09-22

### Fixed

- **Self-hosted Calino can connect directly to plain-HTTP DAV servers**
  ([#179](https://github.com/Ivan-Malinovski/calino/issues/179)). Self-hosted
  builds now permit HTTP CalDAV and CardDAV connections for private-network
  deployments while public builds keep their HTTPS-only connection policy.
  Cross-origin DAV servers must still allow Calino through CORS, and HTTP
  should only be used on a trusted network or VPN.

## [0.33.7] - 2026-09-18

### Fixed

- **Subtasks now keep their hierarchy across task surfaces**
  ([#162](https://github.com/Ivan-Malinovski/calino/issues/162)). Agenda keeps
  cross-day subtasks connected to their parent, aligns the hierarchy guides,
  and uses the same compact completion control as Tasks. Month view marks
  child tasks consistently and lets a parent's subtask indicator open the
  full descendant list, including subtasks due on other days.

- Task-row hover shadows in Tasks are no longer clipped at the sides of the
  scrolling list.

## [0.33.6] - 2026-09-17

### Fixed

- **An empty task or journal query no longer aborts a sync**
  ([#134](https://github.com/Ivan-Malinovski/calino/issues/134)). Some CalDAV
  servers answer an empty `calendar-query` with HTTP 207 wrapping a single
  collection-level 404, which the CalDAV client read as a hard failure. A
  thrown VTODO or VJOURNAL query meant no tasks or journals for that
  calendar and skipped the remote-deletion reconciliation for them. The
  `tsdav` bump to 2.3.3 treats that response shape as "no results", which is
  the remaining half of the fix started in
  [#135](https://github.com/Ivan-Malinovski/calino/pull/135). Thanks to
  [@sllrs](https://github.com/sllrs) in
  [#170](https://github.com/Ivan-Malinovski/calino/pull/170).

### Internal

- CI now uses `pnpm/action-setup` 6.1.0
  ([#164](https://github.com/Ivan-Malinovski/calino/pull/164)).

- The release e2e runner now skips a browser that cannot launch on the host
  instead of failing the whole check and tearing down the browsers that can.
  Set `E2E_REQUIRE_ALL_BROWSERS=1` to make a missing browser a hard error.

## [0.33.5] - 2026-09-16

This is primarily a polish and reliability release. Calino is still evolving, but the overall experience is settling into a much better state.

### Android

- **Updated native Android preview.** The latest native Android APK (`v0.1.1`) is included with this release. It uses the same app identity as the older APK and will likely install over it, so take care and make sure anything important is backed up before upgrading. Follow the development of the native app over at [calino-android](https://github.com/Ivan-Malinovski/calino-android).

### Changed

- **Subscribed `.ics` calendars no longer fire the publisher's reminders**
  ([#165](https://github.com/Ivan-Malinovski/calino/issues/165)). Google and
  most other iCal feeds include `VALARM`; Calino was scheduling those like
  events you created, with no way to turn them off short of hiding the
  calendar. New subscriptions mute by default. Existing ones go quiet on
  upgrade — open the subscription in Settings → Sync → Edit if you wanted
  those alarms. The event form and preview no longer show reminder chips
  that will not fire. Android may still ring a previously mirrored alarm
  until Calino next opens and rewrites the device calendar. Thanks to [@sllrs](https://github.com/sllrs) ([#168](https://github.com/Ivan-Malinovski/calino/pull/168)).

### Added

- **Edit for calendar subscriptions.** The row is no longer only Sync now /
  Remove: Edit reopens the subscribe modal so you can fix a name, URL,
  colour, refresh interval, proxy, or the mute toggle without deleting and
  re-adding. Changing the URL re-fetches into the same calendar. Preconfigured
  feeds keep their URL locked. Thanks to [@sllrs](https://github.com/sllrs) ([#168](https://github.com/Ivan-Malinovski/calino/pull/168)).

### Fixed

- **A queued edit no longer retries with the ETag the server just rejected**
  ([#163](https://github.com/Ivan-Malinovski/calino/issues/163)). When a direct
  write failed with `412 Precondition Failed`, the retry was replayed from a
  snapshot still carrying that dead ETag, so it 412'd by construction — and
  that doomed request consumed the one stale-ETag recovery attempt the retry
  gets. The retry now sends the ETag the local store holds for the resource,
  falling back to the snapshot only when the event is gone from the store. Thanks to [@nSimonFR-ai](https://github.com/nSimonFR-ai) ([#169](https://github.com/Ivan-Malinovski/calino/pull/169)).

## [0.33.4] - 2026-09-14

### Added

- **New native Android build** — a newer debug preview of the standalone
  native Calino Android app. It uses the same package name,
  `calino.malinov.ski`, so it **will install over the old native Android
  app**. It has more features and is significantly sleeker and less janky
  than the old build. The basics have been tested, but not enough to trust it
  with important data that is not backed up.

### Fixed

- **Agenda task times use the due date** — date-only tasks no longer appear
  with an incorrect time after being moved. Thanks to
  [@Pwnion](https://github.com/Pwnion) in
  [#159](https://github.com/Ivan-Malinovski/calino/pull/159).

- **Agenda subtasks stay with their parents** — subtasks are now listed
  immediately beneath their parent when both are due on the same day. Thanks
  to [@Pwnion](https://github.com/Pwnion) in
  [#161](https://github.com/Ivan-Malinovski/calino/pull/161).

## [0.33.3] - 2026-09-12

### Added

- **Very early native Android preview** — a debug APK from the separate
  native Android project is attached to this release as an experimental look
  at where Calino on Android is heading. It is a very early alpha, has had
  very little testing, and is not yet a replacement for the current Capacitor
  wrapper. The wrapper will likely be deprecated once the native app is ready.
  Please don't spend time reporting small missing pieces or polish issues yet;
  feedback on the overall direction and experience is very welcome.

### Fixed

- **A year view that uses the screen** — month grids and their type now scale
  with the available window instead of remaining postage-stamp sized on large
  displays. Thanks to [@Pwnion](https://github.com/Pwnion) in
  [#153](https://github.com/Ivan-Malinovski/calino/pull/153).

- **Discoverable calendar navigation** — the Calino wordmark now acts as a
  home button, and clickable calendar titles have visible hover and keyboard
  focus affordances. Thanks to [@Pwnion](https://github.com/Pwnion) in
  [#152](https://github.com/Ivan-Malinovski/calino/pull/152).

- **Enter submits event and task titles** — pressing Enter in the title field
  now creates or saves through the normal form validation path. Thanks to
  [@Pwnion](https://github.com/Pwnion) in
  [#151](https://github.com/Ivan-Malinovski/calino/pull/151).

- **Category colours in the agenda** — task rows now use their category or
  calendar colour just like event rows. Thanks to
  [@Pwnion](https://github.com/Pwnion) in
  [#156](https://github.com/Ivan-Malinovski/calino/pull/156).

- **Complete category settings sync** — category colours and automatic
  keyword rules now travel with Calino settings, with category IDs remapped
  safely between devices. Thanks to [@Pwnion](https://github.com/Pwnion) in
  [#157](https://github.com/Ivan-Malinovski/calino/pull/157).

## [0.33.2] - 2026-09-08

### Fixed

- **Task completion no longer reverts on refresh** — ticking a task done (or
  undone) from the event form wrote a contradictory `.ics`, where `STATUS` and
  `PERCENT-COMPLETE` disagreed with the completion itself, so the next sync read
  the task back in its old state. `STATUS` and `PERCENT-COMPLETE` are now both
  derived from the task's actual completion, and previously affected tasks heal
  on their next write. Thanks to [@flyklmwl](https://github.com/flyklmwl) in
  [#146](https://github.com/Ivan-Malinovski/calino/pull/146).

- **Calmer agenda** — agenda rows no longer fade and settle into place one by
  one when you move between months, which stacked a fly-in on top of the page
  transition and was most obtrusive in the Android app. Only the page itself
  animates now; completing or deleting a task still collapses its row.

- **Sample calendar dates are real dates** — the sample calendar is shifted into
  the current month on each build, and an event on the 31st could land on a day
  the month does not have (a "September 31st"), which calendar parsers roll over
  into the following month. Days are now clamped to the target month's length.

## [0.33.1] - 2026-09-03

### Added

- **Catppuccin light** — the existing Catppuccin dark theme (Mocha) now has a Latte companion under the same name, so Light/Dark/System can stay on Catppuccin. The accent picker maps the same seven colours onto each flavour. Thanks to [@sllrs](https://github.com/sllrs) in [#141](https://github.com/Ivan-Malinovski/calino/pull/141).

- **Calendar day favicon** — the browser tab icon now shows today's local calendar day and updates automatically at midnight. Native apps continue to use the packaged app icon. Contributed by [@sllrs](https://github.com/sllrs) in [#138](https://github.com/Ivan-Malinovski/calino/pull/138), addressing the behaviour discussed in [#136](https://github.com/Ivan-Malinovski/calino/issues/136).

### Fixed

- **Smoother time picking** — filtered time lists now fit their results, and ArrowUp/ArrowDown updates both the selected time and its highlighted option while editing events and previews. This completes the picker request in [#132](https://github.com/Ivan-Malinovski/calino/issues/132).

- **Reminder-only event edits** — changing only an event's reminders now marks the event dirty and saves it, fixing [#142](https://github.com/Ivan-Malinovski/calino/issues/142) in [#144](https://github.com/Ivan-Malinovski/calino/pull/144).

## [0.33.0] - 2026-08-30

### Added

- **Quicker event entry** — the event form now offers an editable time picker
  with quarter-hour choices, keyboard navigation, and free-form times. It also
  suggests locations you've used recently while letting you type any new
  location. The picker works when creating an event and when editing one,
  completing the time and location improvements requested in [#132](https://github.com/Ivan-Malinovski/calino/issues/132).

## [0.32.0] - 2026-08-29

### Added

- **Event filters in the command palette** — search all stored events, tasks,
  and journal entries by one or more title/description terms, location,
  exclusions, and inclusive date ranges. Results show their calendar, date,
  location, description, and highlighted matches; recurring series stay as one
  row. The date-range and location controls follow the direction discussed in
  the time/location picker request [#132](https://github.com/Ivan-Malinovski/calino/issues/132).

### Fixed

- **Desktop notification icons no longer 404** — browser reminders now use
  Calino's packaged app icon instead of the missing `/appicon.jpg` asset,
  resolving the notification failure reported in [#131](https://github.com/Ivan-Malinovski/calino/issues/131).

- **Partial CalDAV component fetches no longer make calendars disappear** —
  successful event-like records are retained, while deletion reconciliation
  and cursor advancement wait until all requested components succeed. This
  resolves [#134](https://github.com/Ivan-Malinovski/calino/issues/134). Thanks
  to [@sllrs](https://github.com/sllrs) for [#135](https://github.com/Ivan-Malinovski/calino/pull/135).

## [0.31.1] - 2026-08-24

### Changed

- Calendar sync and rendering do less work: day view prepares its layout once
  instead of on every pointer move, and event cards only re-render when their
  own calendar or category changes.

- The app reaches first paint sooner. Contacts sync, reminders, photo import,
  and housekeeping now start after the calendar is on screen rather than
  blocking it.

- Only the selected language's translations are downloaded, and timezone
  definitions are parsed the first time a zone is actually used.

- CalDAV sync skips requests for components a server says it does not support,
  so fewer pointless round trips are made against limited servers.

- Dependencies updated.

### Fixed

- Deeply nested imported task chains no longer overflow the call stack when
  collapse state is derived.

- A server-provided timezone definition is no longer overwritten by the bundled
  copy of that zone.

## [0.31.0] - 2026-08-24

### Added

- **Adjustable themes** let you tune light and dark palettes with live color,
  radius, density, shadow, and event-tint controls. Changes persist locally and
  through settings sync, with contrast warnings for combinations that fall
  below WCAG AA.

- **English, Danish, and German interface languages** can be selected in
  Settings. Natural-language parsing remains English-only.

- **Nested tasks** can be created inline, then expanded or collapsed from the
  task list, agenda, and calendar views. Your disclosure choices persist and
  can follow you through settings sync.

- **Sliding week navigation** lets you move through a seven-day window one day
  at a time while keeping the normal week controls available ([#127](https://github.com/Ivan-Malinovski/calino/issues/127)).

- **Journal entries have a split workspace** for browsing dates and editing the
  selected entry, with layouts adapted for smaller screens.

- **Drag across day cells in month view to create an all-day event** spanning
  the days you swept, instead of clicking one day and editing the end date by
  hand.

- **The command palette treats plain phrases as events.** Typing "lunch" or
  "team offsite friday" offers to create it, while matching existing events
  and calendars still appear below.

- **Fortnightly recurrence phrases** such as "every other day/week/month" or
  "every other monday" are understood by the command palette. This extends the
  recurring-task work tracked in [#96](https://github.com/Ivan-Malinovski/calino/issues/96).

### Changed

- Calendar dates, weekday names, and time displays now follow the selected
  interface language and locale conventions.

- **Multi-day all-day events span the week** as one continuous pill across
  covered days in week view, on desktop and mobile, with overlapping events
  staying aligned.

- Long all-day event titles flow across the days they cover instead of being
  repeated or cut off at each cell boundary. Month view uses the same treatment.

- Calendar, agenda, journal, task, contact, settings, and sync surfaces now
  share the translated interface and locale-aware controls.

- Month, agenda, journal, and mobile calendar layouts have been refined for
  more flexible resizing and navigation.

### Fixed

- Journal entries with a title but no body now sync correctly, and clearing an
  existing entry's body is sent to the server instead of being treated as a
  local-only draft.

- **Journal entries use the local calendar day at UTC boundaries** ([#116](https://github.com/Ivan-Malinovski/calino/issues/116)), so an evening entry west of UTC is no longer filed under tomorrow.

- Agenda, journal, and task dates and labels now follow the selected language,
  including the German and Danish calendar surfaces.

- Agenda task rows remain keyboard-accessible without nesting their completion
  and subtask controls inside another interactive control.

## [0.30.0] - 2026-08-21

### Added

- **The calendar grids are fully keyboard-navigable.** In week and day views, arrow keys move between days and hours, and Enter opens quick-create at the focused slot — matching what month view already did. One Tab lands you in the grid, not one stop per cell. Focused slots announce their date and time to screen readers.

- **A skip-to-content link** is the first thing Tab reaches on every page, jumping straight past the sidebar and header to the calendar.

### Changed

- **WCAG 2.1 AA is now Calino's working accessibility standard,** documented in PRODUCT.md and DESIGN.md. Automated axe-core scans over every main surface (views, settings, event modal, command palette) run in the E2E suite and fail on serious or critical violations.

### Fixed

- **Muted text meets contrast requirements in both themes** — dimmed dates in the mini-calendar and month grid, the current-time label, the settings active-nav item, and several secondary text colors were below the AA ratio and have been adjusted while keeping their visual character.

- **Recurring-event dialogs are announced correctly by screen readers** — they now expose their visible heading as an accessible name.

- **Form controls in the event modal are labelled** — the calendar picker and start/end date fields no longer read as anonymous inputs to assistive technology.

- **Month view day cells no longer nest interactive controls inside a button role**, which screen readers reported as broken structure.

## [0.29.1] - 2026-08-20

### Added

- **A bar at the top of the window says what Calino is waiting on.** Connecting an account, importing a file or saving over a slow link no longer looks like a hang. Quick saves don't flash it up, and timer-driven syncs stay silent.

- **The sidebar says when changes haven't reached the server,** how many are waiting, and offers to send them now. They also go out the moment you're back online.

### Changed

- **Saving an event closes the form straight away** instead of waiting for the server. Failures are still reported. Editing a single occurrence of a repeating event now updates immediately too.

- **Views open without a placeholder on Android** — they're prepared shortly after launch.

- Calino sets up its server connection once for the whole app rather than in around twenty places, most noticeably when turning a phone sideways.

### Fixed

- **Self-hosted servers work over plain HTTP on Android** ([#119](https://github.com/Ivan-Malinovski/calino/issues/119)), including with your own certificate authority. Since `http://` really does send your password unprotected, the account forms now say so.

- **The agenda heading no longer shrinks on the current month,** where the "Today" button drops out and took the bar's height with it.

- An event's title lines up with its edit button, and a long title fades at the edge rather than being cut mid-letter.

## [0.29.0] - 2026-08-19

### Added

- **Drop an .ics file onto Calino to import it.** Drag a calendar file from your file manager anywhere onto the window and Calino shows you what's in it before anything is saved: how many items, what they are, and which calendar they'd go into. Events, tasks and journal entries all come through — the old importer in Settings quietly dropped everything that wasn't a plain event. You can send them to an existing calendar or have a new one made for them on the spot.

  Anything already in the chosen calendar is left alone rather than duplicated, and the review step tells you how many it's going to skip, so re-importing a file you've imported before is safe. Imports into a synced calendar are now pushed to the server as well; previously they only ever existed on the device you imported them on. Settings → Data → Import opens the same review step, so both routes behave identically. Dropping anything that isn't a calendar file does nothing except say so.

- **Export a single event, a whole calendar, or everything.** A **⋯** button next to Cancel at the bottom of the event form offers "Download .ics" for the event you're looking at — a repeating event exports as the series it is, not as the one occurrence you happened to open. Right-click a calendar in the sidebar for "Export Calendar (.ics)" to get everything in it. Settings → Data still exports the lot in one file. Filenames are taken from the event's title, with the characters your file system won't accept swapped out.

- **Attendees on events.** Events now carry attendees and an organizer, and the event form has a section for them: type an email, press Enter. They're written to the server in the standard way, so other calendar apps see them and the people your colleagues invite you alongside show up here — until now Calino discarded that information entirely on both sides.

  Each attendee shows whether they're free at that time. This is worked out from your own calendar alone: an attendee reads **Busy** when another event you can see names that same person at an overlapping time, and **Unknown** — the usual answer — when there's simply nothing to go on. It is a hint, never a block: a clash is pointed out above the list and you can save regardless. Calino does not ask anyone's server about anyone's availability, so nothing about who you're meeting leaves your device.

  The same **⋯** menu will open a message to everyone on the list in your mail program, with the event's details already written out, or copy their addresses to the clipboard if you'd rather paste them somewhere yourself — useful if your system has no mail program set up to be opened.

- **A second time zone down the side of the week and day views.** Settings → Calendar → Secondary Timezone adds a second column of hours next to the usual one, so you can see at a glance what 15:00 here is over there. Pick any zone and give it a short label of your own — "SF", "HQ" — or leave it to name itself. It follows daylight saving in both zones independently, so the offset between the two columns changes on the right dates rather than being frozen at whatever it was when you set it up. Off by default, and synced along with the rest of your settings.

- **An event now says which zone it's anchored in.** An event created in another zone — by a colleague, or by you before you travelled — used to look like any other: a 09:00 Los Angeles meeting simply read 18:00 here, with nothing on screen saying those were different clocks. Cards in the calendar now carry a small zone badge, and opening the event shows its own local times under the date fields ("09:00–09:30 in Los Angeles"), including the day, when it falls on a different date over there.

  The fields themselves still work in your zone — a personal calendar answers "when do I turn up", and a form whose meaning depended on which event you opened would trade one confusion for a worse one. The badge only appears when the zones actually differ. One consequence worth knowing: events you make now carry your own zone, so travelling will make the badge appear on them. That is the badge doing its job — they are anchored where you made them.

### Changed

- **Syncing only fetches what actually changed.** Calino used to re-download every calendar in full on every sync. It now asks each server what has changed since the last time it looked, and fetches just those items; a calendar the server reports as untouched is skipped without a single request. On a large account this is the difference between seconds and a moment. Servers that don't support the standard for this — it's an optional one — fall back to the old full listing automatically, and Calino falls back on its own if a server ever rejects its bookmark, so there is nothing to configure and nothing that can get stuck. Which route each calendar took is written to the browser console, since a sync that correctly did nothing and a sync that silently failed otherwise look identical.

- **Editing an event no longer discards what Calino doesn't understand.** Calino used to rebuild a calendar entry from scratch every time you saved it, which meant anything it has no feature for was destroyed the moment you touched an event another app had written — location coordinates, privacy class, priority, categories another client set, relationships between items, extra attendee details, and every custom field. It now edits the original entry in place: the parts Calino owns are updated, everything else is left exactly as it was, including alarms it didn't change and the identifier of the app that created the entry. If that ever fails it falls back to the old behaviour rather than not saving at all.

### Fixed

- **A repeating event keeps the weekdays you picked** ([#126](https://github.com/Ivan-Malinovski/calino/issues/126), reported by [@donderbolt](https://github.com/donderbolt)). A late-evening series repeating Monday–Friday showed up Sunday–Thursday for anyone west of UTC: the repeat rule was being worked out against UTC days rather than yours, and 23:00 on Monday in New York is already Tuesday in UTC. Series are now expanded in your own zone, at the wall-clock time you chose, and stay there across daylight saving.

  New timed events are also written with your zone attached, the way every other calendar app writes them. Before, they were stored as a bare instant with no zone at all, so even once Calino displayed them correctly, every _other_ client reading the same calendar kept getting the old shifted weekdays. Existing zone-less events are still read the right way round, so nothing needs re-saving.

- **All-day tasks are readable in the week view on a phone** ([#120](https://github.com/Ivan-Malinovski/calino/issues/120), reported by [@YW5uaWth](https://github.com/YW5uaWth)). They appeared as bare checkboxes with no title, filed under the wrong day. The row they lived in was laid out across the width of the screen while the days themselves scroll sideways, so each one got about 45 pixels and sat wherever that offset happened to land. All-day tasks and events now sit in the day's own heading, as they already did in the day view; a busy day shows two and collapses the rest behind a tap. All-day _events_ were not drawn at all in the mobile week view before this — they are now.

- **A new event is never filed into a calendar you can't write to.** If a read-only calendar — a subscription, or one the server grants you no write access on — happened to sort first, the event form picked it by default and then refused to save: Create greyed out, the picker showing the calendar it had just chosen itself, and nothing on screen explaining why.

- **Edits made offline survive.** A queue of pending changes could lose entries in several ways: two edits to the same event overwrote one another, an edit made while offline could be dropped rather than held, and a change the server rejected because someone else had edited the same item first was discarded instead of being retried against the newer version. Failures are now told apart from one another — a full mailbox, a permission problem, a server asking you to slow down — and retried on terms that suit each, rather than all being treated as one kind of "didn't work".

- **Importing a .ics file copes with what real files look like.** Files saved by Windows tools, files with several calendars concatenated together, and files whose repeating events were split across separate blocks all now import correctly rather than partially or not at all.

- **Server accounts with non-ASCII passwords connect.** Credentials were encoded in a way that mangled anything outside plain ASCII, so a password with an accented character failed to authenticate with no useful explanation. Account discovery also follows redirects properly and reads per-calendar permissions correctly where a server reports them as a list, which is what several do.

## [0.28.1] - 2026-08-13

### Fixed

- **A journal entry is filed under the day you're actually on** ([#116](https://github.com/Ivan-Malinovski/calino/issues/116), reported by [@riblet](https://github.com/riblet)). West of UTC, an entry written in the evening was dated tomorrow: the new-entry form took "today" from UTC rather than from your own clock, so anything after about 7pm in New York — or 4pm on the US west coast — was stored a day ahead. A journal entry's date has no time zone attached to it, so that wrong day was written to the server as-is and read back the same way. The `T` shortcut and the palette's "New journal entry" took their date from the same place and are fixed with it. East of UTC this never happened, which is why it went unnoticed for so long.

  Entries already filed under the wrong day are not moved — Calino can't tell which ones were misdated and which ones you dated deliberately. Their date is editable in the entry itself.

- **A repeating event that ends on a date now ends on that date.** Two faults, both only visible west of UTC. The description under a repeating event read one day late — set a series to repeat until 31 December and it told you "until January 1, 2026", because the end date was being shown in UTC rather than in your zone. And an all-day series was _sent to the server_ a day late, as a moment in time rather than a plain date, which is both a day too long and not what the calendar standard permits for an all-day event. Other apps reading the same calendar saw the extra day too.

  Series saved before this fix are repaired as they're read, so the extra day stops being drawn straight away, and the correction is written back the next time that series is saved.

- **Editing a task's due date from its preview no longer wipes its time.** Clicking the date on a task's preview popup, changing it and saving turned the task into an all-day task: the time was only read from the time field, which stays empty unless you open it. The task's own time is now kept unless you actually change it — clearing the time field is still how a task becomes all-day. The same edit also left the task's end behind its new start, which was enough for it to be filed as broken and disappear from the calendar altogether.

### Removed

- **The time zone setting.** Settings → General offered a time zone picker that said "All events will be displayed in this timezone" and did nothing at all — Calino has always shown every date and time in the zone your device is set to, whatever this was set to. Rather than leave a control that made a promise it didn't keep, it's gone. Nothing about how your calendar is displayed changes. If another client syncs a time zone preference through Calino's settings sync, that value is still carried across untouched.

## [0.28.0] - 2026-08-12

### Added

- **A right-click menu on tasks** ([#107](https://github.com/Ivan-Malinovski/calino/issues/107), requested by [@skvsree](https://github.com/skvsree)). Right-click a task — in the tasks list, in the sidebar, or on a task pill in the calendar — and you get the things you'd otherwise have to open the whole form for: push it to tomorrow, pull it back to today, bump it a week, tick it off, or delete it. "Next week" counts from the task's own due date, so a scheduled task keeps its weekday; an overdue one counts from today instead, rather than being moved to a date that has also already passed. Whether you're offered "tomorrow" or "today" depends on where the task sits: anything already due today can only move forward. On a phone, long-press does the same thing. Deleting from here still gives you the usual few seconds to undo. Repeating tasks get the menu too, minus the reschedule shortcuts — moving one occurrence of a series is a different question, and it stays in the form for now.
- **Photo import can create tasks, not just events** ([#106](https://github.com/Ivan-Malinovski/calino/issues/106), requested by [@skvsree](https://github.com/skvsree)). Scanning a photo in the Android app now recognises to-do lists as well as flyers and invites: each item found in the picture appears in the review sheet with an Event/Task switch, and a photo of a hand-written list arrives with everything already switched to Task. The switch is yours either way — flip anything the model read as an event into a task before you confirm it, and vice versa. A photo can produce a mix of both; each opens its own form as you work through them.

### Fixed

- **Tasks with a description no longer overlap each other in the tasks list.** Every row was assumed to be the same height, so a task carrying a description — which needs a second line — lapped over the row beneath it. Rows are now measured individually, which also sorts out long titles that wrap onto another line. This only ever showed up once the list was long enough to scroll, which is why a short list always looked fine.
- **The circle on an agenda task row now ticks the task off.** It looked like a checkbox but was purely decorative: clicking it fell through to the row underneath and opened the task for editing instead. It is a real checkbox now — clicking it completes or un-completes the task, keyboard users can reach it and see where their focus is, and screen readers announce it properly. Ticking off one occurrence of a repeating task from here does the same thing it does everywhere else: that occurrence only, leaving the rest of the series alone. The spacing around it has been evened up to match an event row while we were in there.

## [0.27.4] - 2026-08-11

### Added

- **Tasks and events now carry a creation date** ([#112](https://github.com/Ivan-Malinovski/calino/issues/112), reported by [@riblet](https://github.com/riblet)). Everything Calino writes to a server now includes `CREATED` and `LAST-MODIFIED` alongside the `DTSTAMP` it already had. RFC 5545 doesn't require `CREATED`, but plenty of software assumes it is there — the reported case is MMM-CalDAV-Tasks, which appends `COMPLETED` _after_ `END:VTODO` when it can't find one, corrupting the task.

  `CREATED` is now also read back when Calino pulls a task or event in. That matters more than it sounds: Calino rebuilds each component from scratch on every save, so before this change a creation date written by any other client was silently dropped the first time you edited that task here. Records that predate this — and ones whose server copy never had a `CREATED` — get stamped with the current time on their next save, and hold that value from then on. `LAST-MODIFIED` tracks each write and matches the `DTSTAMP` on it exactly.

### Changed

- **The default reminder now seeds new events instead of silently applying to all of them.** Setting a 15-minute default used to mean every event without its own reminder notified you 15 minutes ahead — but the event's form showed no reminder at all, so there was nothing to look at and nothing to remove. Worse, deleting an event's last reminder did nothing: an empty reminder list was indistinguishable from one that had never been set, so the default came straight back and the event notified anyway.

  "Default Reminder" now does what its name suggests: a new event opens with that reminder already in place, as a chip you can change or delete like any other. What the form shows is exactly what will fire — on the web, in the Android app's own notifications, and in the calendar Calino mirrors to Android. Events created without opening the form get it too: quick-add from the command palette, and the birthday and anniversary events made from a contact. The setting has gained a **None** option for starting new events with no reminder at all.

  Worth knowing before you upgrade: events already saved without any reminder will stop notifying, because they genuinely have none. If you relied on the old blanket behaviour, open those events and add a reminder. Tasks are unaffected — they never took the default.

### Fixed

- **An "At time of event" reminder survives syncing.** A reminder set to fire at the moment the event starts was written to the server correctly but discarded when Calino read it back, so it worked until the next sync and then quietly disappeared. Zero minutes was being treated as "no reminder" rather than as a real choice. This is easier to run into now that the default reminder can be set to "At time of event".

- **Duplicated events are saved to the server.** Duplicating an event — from the context menu, ctrl+clicking it, or ctrl+dragging it to a new slot — only ever created the copy locally. It looked right until the next sync, which removed it again: the server had never been told about it. The copy is now pushed like any other new event, and a failed push is queued for retry rather than lost.

- **No stray horizontal scrollbar in the sidebar.** On the desktop layout the sidebar sometimes showed a scrollbar along its bottom edge even though nothing extended sideways.

- **Journal entries write their timestamps in UTC.** `CREATED` and `LAST-MODIFIED` on a journal entry were emitted as floating local times, which RFC 5545 §3.8.7 doesn't allow — a server or client in another zone read them hours off.

- **The Calino wordmark sits centred against its diamond.** The serif line box reserves room for descenders that "Calino" hasn't got, so the word rode high next to the diamond. The rotated diamond was also clipped along its left edge — the inset was measured off the unrotated square, ignoring its wider diagonal — and the mobile brand row sat closer to the top of the screen than the desktop header's does.

## [0.27.3] - 2026-08-07

### Added

- **Server diagnostics.** Settings → Sync now has a **Diagnose** button on each account, and a failed connection in the Add/Edit Calendar dialog offers to run it. Instead of one "this may be a CORS issue" catch-all, Calino probes the server check by check — is it reachable, does it allow cross-origin requests, are the credentials accepted, does it speak CalDAV, does it allow the methods and headers sync needs, can it list a collection, does it answer REPORT queries, is the ETag readable — and tells you exactly which header or method to add. There's a **Copy report** button for pasting into a bug report; it keeps your server's hostname and drops your username, password and proxy URL.

  Two things worth knowing. Browsers deliberately hide a server's `Access-Control-Allow-*` headers from JavaScript, so some verdicts are marked **inferred**: deduced from which requests survived rather than read off the wire. Adding `DAV, Allow` to your server's `Access-Control-Expose-Headers` lets Calino read those directly, and the Android app has no CORS layer at all, so everything there is observed. Separately, there's an opt-in **write test** that creates one temporary event and deletes it again — it's the only way to be certain the ETag comes back on writes, so it sits behind its own button.

  Diagnostics account for URLs that aren't a single calendar. Some servers redirect discovery past the CalDAV endpoint and on to their web interface — Radicale sends `/.well-known/caldav` to `/` and then to `/.web` — so if the discovered address turns out not to speak DAV, Calino falls back to the address you entered rather than reporting the web page's refusal as a rejected password. And pointing diagnostics at a principal or home set rather than one calendar skips the write test with an explanation, instead of failing on a request that URL could never have accepted.

### Changed

- **A plain-http server now says why it can't be reached.** Calino is served over https, and browsers refuse to let an https page talk to an http one — so a DAV server on plain http inside a LAN failed with the same "couldn't reach the server" as one that was switched off. Diagnostics now names it, and says that the Android app isn't affected.

- **Clearer errors when adding a server.** A failed connection used to show the underlying exception spliced into a sentence — "Connection failed: Failed to fetch. This may be a CORS issue" — which named CORS even when the real cause was a typo in the address or a server that wasn't running, and showed "Server returned status 401" rather than saying the password was refused. Both dialogs now explain the failure instead, and offer to run diagnostics. The first-run setup page had its own separate copy of the connection test, with no hints and no diagnostics; it now uses the same one as everything else.

- **The rest of the calendar actions explain their failures too.** Syncing from the sidebar, renaming a calendar, changing its colour, deleting it, creating one on the server and subscribing to a webcal feed all used to put the underlying exception straight into the toast — most often a bare "Failed to fetch". They now say what went wrong, in the same words as everything else.

- **Clearer sync error messages.** The inline error in Settings and the toast that accompanies it were written separately and had drifted apart, so the same failure could be described two different ways — and one branch could never fire at all. They now share one classifier. Timeouts, server-side 5xx errors, and "this changed on another device" conflicts previously fell through as raw technical text and now get their own explanation, and the CORS message points at the new diagnostics rather than only dumping a block of headers.

### Fixed

- **A recurring task edited to a specific time no longer appears twice** ([#96](https://github.com/Ivan-Malinovski/calino/issues/96), reported by [@MaliciousPoro](https://github.com/MaliciousPoro)). Taking one occurrence of an all-day recurring task, switching its due date from "date only" to "date and time" and saving it as "this task only" left two rows on that day — one with the new time, one without. They were the same task, so editing either changed the timed one and deleting either removed both. A single occurrence that's been detached from its series is filed under the slot it replaces, and that slot belongs to the series, not to the edited copy; the edited copy was being filed under its own new time instead, so the original slot was never hidden. Saving as "this and following" or "all tasks" was unaffected.

- **Opening Calino always starts on the current month.** The month you were last browsing was saved and restored, so a new tab could open on June because that's where the previous session left off. The view you were in still comes from your default-view setting; only the date is reset.

- **Contacts reached through a CORS proxy no longer lose track of where an entry lives.** The same double-prefixed address fixed for calendars in 0.27.2 was still present on the contacts side.

## [0.27.2] - 2026-08-05

### Fixed

- **Deleting a task, event or journal entry on a remote calendar works again** ([#110](https://github.com/Ivan-Malinovski/calino/issues/110)). It reported "Failed to sync deletion. It will be retried." and left the item on the server, which answered with a 412. Calino asks the server for the entry tag it needs to confirm a change, and Baikal and Nextcloud write the quotes in that tag escaped — Calino was reading them literally and quoting the escape codes back, so the server never recognised its own tag. Radicale writes them plainly, which is why it depended on which server you use. The same fault affected editing and deleting contacts.

  It only ever showed up in the browser, never in the Android app, and only when you deleted something before the next sync had run — which is why it looked like it came and went. Present since 0.20.0.

- **Calendars reached through a CORS proxy no longer lose track of where an entry lives.** The address Calino stored for a newly created entry had the proxy's address folded into it a second time, so the next request went nowhere. Deleting was the operation that showed it, since it's the one with no fallback to fall back on. Addresses already stored this way keep working and correct themselves at the next sync.

## [0.27.1] - 2026-08-04

### Added

- **The time fields now respond to scrolling and to the arrow keys**, the way the date fields already did. Point at a start or end time and scroll, or focus it and press ↑/↓, to step it in 15-minute jumps — the same step the date fields use.
- **Search results tell you what they are.** Tasks and journal entries have their own headings in the command palette rather than all being filed under "Events", and anything that repeats is marked with a ↻ and the pattern it follows ("Every week on Tuesday").

### Fixed

- **Editing a recurring task from the small preview popup no longer turns it into an event** ([#96](https://github.com/Ivan-Malinovski/calino/issues/96)). Editing through the full modal was fixed in 0.27.0, but the popup had the same fault untouched: choosing "this occurrence" or "this and following" rebuilt the task as an event and lost its due date, priority and completion state.
- **A whole-day task converted to an event now stays on one day.** It stretched across two in the month view, because a task's due date was being carried over as the event's end.
- **Editing or deleting a repeating task asks about "tasks".** Both dialogs offered "All events" / "This event only" whatever you had selected.
- **Opening a journal entry from the command palette opens the journal**, rather than an event modal that couldn't display it.
- **A repeating event or task found in the command palette is shown at its next occurrence**, not at the date the series began — which for a long-running weekly was years ago — and opening it lands on that occurrence, so an edit asks which occurrences you meant. An occurrence you've edited separately no longer appears as a second, near-identical result beside its own series.
- **Dates in the command palette follow your 12/24-hour setting**, and an all-day or journal result no longer shows a spurious time — or, in a timezone behind UTC, the wrong day.
- **Scrolling the month view no longer changes month while there's still calendar to see.** In a short window the grid doesn't fit, and every scroll towards the last week flipped the month instead of showing it. The month changes only once the grid has nothing left to scroll.

## [0.27.0] - 2026-08-03

### Added

- **Tasks can repeat.** "Exercise every Tuesday" is now a single task rather than a copy-paste job every week. Set a due date, tick **Recurring**, and pick a pattern with the same controls events use. The Tasks list shows the series as one row on its next due date; tick it and it advances to the next one, with the occurrences you've finished kept under the **Completed** filter. Hovering the repeat symbol tells you the pattern, when the next one is due, and how many you've done. Recurring tasks also appear on the right day in the month, week and day views, and can be ticked off from there. Raised in [#96](https://github.com/Ivan-Malinovski/calino/issues/96).

  It's built on plain RFC 5545 — an `RRULE` on the task plus one completed instance per occurrence, exactly as Thunderbird writes them, with no vendor-specific properties. A repeating task you create in Calino reads correctly in other CalDAV clients, and theirs read correctly here. (Tasks.org and OpenTasks represent repeats in a non-standard way and will only partly agree; that's a known limitation on their side.)

  Recurrence isn't offered on a task with no due date — there'd be nothing for the pattern to count from — nor on subtasks or tasks that have subtasks, since a parent/child link has no per-occurrence meaning. The option explains itself rather than quietly disappearing.

- **Android: your events can now live in the device calendar too.** A new **Sync to Android Calendar** switch in Notification settings copies your CalDAV events into Android's own calendar, which means the system delivers your reminders — they arrive on time whether or not Calino has been opened recently, instead of only for events the app already knew about last time it ran. It also puts your calendar in front of everything else on the phone that reads it: home-screen calendar widgets, Wear OS, Android Auto and Assistant. The copy is one-way and read-only: Calino stays the only thing that writes to your CalDAV server, and turning the switch off removes the mirrored calendars again. Off by default, and it asks for calendar permission when you turn it on.
- **Android: the device calendar now stays up to date on its own.** With **Sync to Android Calendar** on, Calino checks your CalDAV server for new events roughly once an hour in the background, so an event someone adds on your laptop — or an invitation that lands while your phone is in your pocket — reaches the device calendar and reminds you at the right time, without you having opened Calino since. Previously the mirror only ever held what Calino had already seen, so the reminder you most needed was the one it couldn't give you.

### Fixed

- **Auto rollup in the month view now measures what a day actually holds.** It costed every row at the height of a full event card, so a day of short rows — task pills, past-week events, multi-day bands, rolled-up recurrences — said "+N more" with half the cell still empty. Each row is now costed at the height it really renders at, measured off the page rather than assumed, so it also follows a change of theme, font size or browser zoom. Cells in a window too short to fit the month were being underestimated as well, and rolled up while the row they sit in had room to spare.
- **A day that overflowed both its events and its tasks showed "+1 more" twice.** There is now one rollup line per day, counting both, and the popup it opens lists the day's tasks alongside its events.
- **A repeating all-day event landed on the wrong day of the week east of UTC.** "Every Tuesday" generated Wednesdays for anyone ahead of UTC, including all of Europe. This affected events as well as the new recurring tasks.
- **Tasks due on an all-day date could show up a day early** for anyone behind UTC.
- **Recurring tasks written by other clients no longer lose their pattern.** Calino previously read such a task as a single one-off and dropped its repeat rule the next time it saved, along with the task's location and URL.

## [0.26.0] - 2026-08-02

### Added

- **Arrange the view switcher however you like.** Long-press a tile in the mobile view grid and drag it where you want it; on desktop, drag a tab along the strip. Your arrangement is remembered, and everything follows it — the tabs, the mobile grid, and the order that swiping and the `<`/`>` shortcuts step through. Reordering is also available from the keyboard with Alt+←/→ on a focused tab.
- **Pinch the week view on a phone to fit more days on screen.** It compresses the day columns rather than zooming, down to about five days at once. Vertical zoom stays a desktop gesture. Pinch had previously never worked on touch at all — the gesture library's touch handlers were never actually bound.
- **The month view can now decide for itself how many events a day shows.** "Events Before Rollup" in Calendar settings has a new **Auto** option — now the default — which fits as many cards as the day cell physically has room for and rolls the rest into "+N more". Resize the window and the count follows: shrink it and cards move into the rollup, grow it and they come back. Compressed past weeks get proportionally fewer, and tasks keep a row of their own. A fixed 2–5 is still there if you prefer a count that never moves.
- **Event colour strength is now yours to set.** Under Appearance, when you're on the default theme, **Subtle / Balanced / Vivid** controls how much of a calendar's colour shows on its events. Subtle is the default and looks exactly as Calino always has; the stronger settings make it easier to tell calendars apart at a glance without changing anything else about the design. Raised in [#31](https://github.com/Ivan-Malinovski/calino/issues/31).
- **The divider in the tab strip is now yours to place.** It's an element you drag like any tab, rather than a fixed boundary between "calendar" and "everything else", so you can group the tabs however makes sense to you.

### Changed

- **The default theme is now legible throughout.** Text that was too faint to read comfortably has been darkened across the app — secondary labels, weekday headers, week numbers, the time and location on an event, out-of-month dates, and the muted greys generally. Every one of them now meets the WCAG AA contrast standard on every surface, in both light and dark mode.
- **Today's date, and every primary button, can actually be read.** White text on the warm brown accent was well below the readable threshold — worse still in dark mode. The accent keeps its exact colour wherever you see it as a rail, dot or tint; where it has to carry text it now uses a deeper shade of the same brown, and dark mode switches to dark text on the accent instead of white.
- **Status colours are readable rather than decorative.** Green, red and amber were the stock palette, tuned for a white page and washed out on Calino's cream one — the sync-failure icon in particular was near-invisible and faded further as it pulsed.
- **Primary buttons in the Catppuccin theme use its own contrast colour** instead of always being white, which was close to unreadable on its light blue accent. Other custom themes are unchanged.
- **The "+N more" popup now has the same glass, border and shadow as the event preview**, so it reads as a card floating over the month rather than part of the grid.
- **Picking which calendar a journal entry goes into is now a row of chips** with each calendar's colour, instead of a full-width dropdown — the choices are visible without opening anything, and it matches the category picker. The entry form's `+ Add` is now `+ More`.

### Fixed

- **Clicking an event in the "+N more" popup opens that event.** It opened an empty modal instead, as if you were creating a new event: the popup is drawn outside the day cell but its clicks still travelled through it, so the cell's own "new event on this day" fired on top of the one you asked for.
- **The "+N more" popup stays on screen.** Opened from a day late in the week it ran off the right edge, and from the last row of the month off the bottom — it now settles inside the window, and a long list scrolls rather than hanging past the edge.
- **The icons in the event preview are no longer shaved off at the top** (#93). They were drawn hard against the edge of their own canvas — the calendar's tick marks and the clock face lost their rounded tops, and the location pin was drawn past the edge outright and clipped flat.
- **The view switcher, the mobile grid and view cycling now agree on one order.** They were each built from a separate hardcoded list that had drifted apart, so the tabs read Month, Year, Week… while the mobile grid read Month, Week, Agenda… and swiping stepped through a third order again.
- **Cycling views no longer stops on Journal or Contacts when they're switched off.** The `<`/`>` shortcuts and the two-finger swipe visited them regardless.
- **Dragging a tile more than one place now moves the tile you're actually holding.** Each cell crossed during a drag was worked out from the arrangement as it stood when the drag began, so every step overwrote the one before it and only the last one survived — dragging across the row left your tile where it started and shuffled two others instead.
- **The view grid no longer closes underneath you mid-drag.** Dragging a tile downwards was also read as a swipe-to-dismiss on the sheet, which shut the whole panel on release.
- **Long-pressing a tile no longer selects its label** or raises the text-selection popup over it.
- **A quick horizontal flick in the week view no longer jumps a whole week.** The day columns scroll under the same gesture, so any flick meant to bring the next day into view also paged. Swiping now scrolls the days first and only changes week once the strip is already at that end.
- **The week grid's day headers stay opaque as you scroll sideways on mobile.** The header strip was only ever as wide as the screen while the day columns ran on past it, so the days you scrolled into view had nothing painted behind them. The same fault also unpinned the hour column, which slid off the left edge partway through the week instead of staying put.
- **A dragged tab lands where you drop it.** The move was being applied twice, so releasing a tab one place along undid itself and a longer drag settled one place to the left of where you let go. Where it lands is also worked out from where the tab would actually come to rest now, rather than from the widths of the tabs it passes — those disagree once labels differ in width.

## [0.25.5] - 2026-08-01

### Added

- **Swipe the sidebar closed on mobile.** The panel follows your finger and either completes its exit or springs back when you let go, instead of waiting for a threshold and then jumping.
- **Controls that only appeared on hover are now reachable on touch** — on a phone there is no hover, so they were simply invisible.

### Fixed

- **Contact relations pointing at a server-generated ID now resolve to a name.** Relations only resolved when the underlying ID happened to be a canonical UUID; servers that mint readable IDs (Radicale among them) left you looking at a raw `urn:uuid:…` string. Group member lists get the same fix. A relation whose contact isn't loaded now reads _Unknown Contact_, with the ID kept on hover.
- **Contacts no longer fill up the browser's storage.** Photos moved into a proper database and the raw card data is no longer kept twice, so a large address book stops throwing _QuotaExceededError_ — which had also been breaking task and event saves, since every part of Calino shares that storage. Fixes [#91](https://github.com/Ivan-Malinovski/calino/issues/91).
- **The on-screen keyboard no longer covers what you're typing on Android.** The app now resizes to sit above it.
- **Tapping a day in month view does one thing.** Compact mobile layouts had overlapping tap targets, so a tap could select a day and open the day sheet at once. Fixes [#79](https://github.com/Ivan-Malinovski/calino/issues/79).
- **Dragging the month/agenda divider no longer changes the date** under your finger, and no longer stutters.
- **The screen stopped flashing** when swiping the sidebar closed, and the dimmer now fades out continuously rather than snapping back to full strength for a frame.
- **The view switcher stays put when you open Tasks.** The Tasks view adds a project filter to the header, and the switcher used to shift sideways to make room for it.
- **Form fields no longer zoom the page on iOS** when focused.
- **Muted text in dark mode meets WCAG AA contrast.**

### Changed

- **Calino starts faster.** Settings, the privacy page and the command palette now load on demand instead of riding along in the initial download.
- **Typography and colour cleanup**: the display typeface is now the intended one, light-mode neutrals are warmer, shadows are cast in black (and dropped entirely in dark mode), and colours that had drifted off the palette were brought back onto it.
- **Header alignment**: the month title and view-switcher labels sit on their true vertical centre.

## [0.25.4] - 2026-07-31

### Added

- **Events move between calendars — for real this time.** Changing an event's calendar used to look like it worked until the next sync quietly put it back; the move now happens on the server, so events stay where you put them — including recurring series with their individual exceptions, and even across accounts. Fixes [#86](https://github.com/Ivan-Malinovski/calino/issues/86).
- **Contact birthdays & anniversaries actually land on your calendar.** "Add to calendar" used to write only locally, so the event vanished at the next sync; it is now saved to the server, survives reloads, and — with more than one writable calendar — you get to choose where it goes. Undo removes it everywhere, and deleting the contact cleans up its birthday events too. Fixes [#84](https://github.com/Ivan-Malinovski/calino/issues/84).
- **Journal entries can be filed into the calendar of your choice** — and moved between calendars (or back to the Offline calendar) any time you edit one. Fixes [#89](https://github.com/Ivan-Malinovski/calino/issues/89).
- **Journal entries show their month and year**, so a June 5th entry can't be confused with an April 5th one. Fixes [#85](https://github.com/Ivan-Malinovski/calino/issues/85).
- **Hiding a calendar in the sidebar now hides its journal entries everywhere** — the list, the day sheet and the month-grid dots — exactly like events and tasks. Fixes [#88](https://github.com/Ivan-Malinovski/calino/issues/88).
- **Contact relations resolve to the person they point at.** A relation entered as a UUID used to display as a raw `urn:uuid:…` string forever; it now shows the contact's name, is clickable, and works across address books. Relations and group members are picked from a searchable list instead of typed by hand. Fixes [#87](https://github.com/Ivan-Malinovski/calino/issues/87).

### Fixed

- **Birthdays and anniversaries could show the wrong day** (age off by one) in timezones west of UTC — a birthday on July 1st was sometimes counted as June 30th.
- **Editing an event twice in a row could fail to save** on some calendar servers; consecutive edits now save reliably.
- **A contact whose only extra detail was a relation, a language or group membership showed an empty page** — the whole details section was hidden unless there was also an email, phone, address, website or messaging handle.

### Changed

- **Typing in the journal and opening contact details are noticeably snappier** with long lists.

## [0.25.3] - 2026-07-27

### Fixed

- **Deleting a contact really does delete it this time.** The fix in 0.25.2 addressed the wrong layer: the DELETE was still being aimed at nothing, so the contact came back on the next sync — most visibly after adding a contact and then deleting a different, older one. Three separate faults had to line up, and all three are now fixed. The address Calino stored for a contact on the server was being read out of the contact's _website_ field, so anyone without a website had no address at all (the delete was quietly dropped and marked done) and anyone with one had their homepage stored instead. Server revision tags were double-quoted when sent back, which every conditional delete and edit rejected with a 412. And creating a contact by filling in a name but leaving the title blank produced a card with no display name, which strict servers reject outright with a 400. Re-fixes [#75](https://github.com/Ivan-Malinovski/calino/issues/75).
- **A write the server refuses is now reported instead of retried forever.** Rejected changes were replayed on every sync indefinitely, and the affected contact was frozen — it would neither update from the server nor disappear. Calino now gives up after three attempts and tells you what the server said, by name: _Couldn't delete "Bob" on the server: 400 Bad Request_.
- **Two syncs of the same account no longer race.** The slower one used to write back a contact list it had read before the other finished, restoring contacts you had just deleted. Syncs now run one at a time, and a change made while a sync is in flight still gets its own pass rather than being skipped.
- **Double-clicking Save when creating a contact no longer creates two of them.**
- **Contacts sync with servers that don't expose revision tags to the browser** (a CORS default that affects many reverse-proxy setups). Previously the delete or edit was silently skipped.
- **The agenda scrolls where you'd expect.** It jumps to today when you press Today or navigate into the current month, and to the top of the list for any other month — before, it could land mid-month or be clamped to the wrong position mid-transition. Long months also scroll without stuttering.
- **Month view leaves room for the navigation pill again** when the agenda split is off, and gets out of the way while you're typing so the pill doesn't float over the keyboard.
- **Dragging the split-view divider downwards no longer triggers a pull-to-refresh**, and a pull can't start a second refresh while one is already running.
- **Calino opens in the default view you chose in Settings**, instead of whichever view you happened to be in last time.
- **Haptics on Android are immediate and much gentler.** Feedback was queued through a bridge that delayed it by 5–10 seconds, which made it feel broken rather than responsive. **Haptics are now off by default** — turn them on in Settings → General. Fixes [#76](https://github.com/Ivan-Malinovski/calino/issues/76).

### Added

- **Past days in the agenda can be faded out** — Settings → Calendar, with three choices: Never, Current month, or All.

## [0.25.2] - 2026-07-26

### Fixed

- **The calendar no longer gets slower as you store more events.** Every view switch, month navigation and edit rebuilt the entire event index from scratch — four full passes over every event you have — so the cost of moving around scaled with your whole calendar rather than with what's on screen. It's now built once per change and range queries binary-search their window. On twelve month queries with 20,000 events: 1088ms → 2.8ms. Partially addresses [#73](https://github.com/Ivan-Malinovski/calino/issues/73).
- **The agenda view is virtualized**, so a long month renders only the rows in view instead of every card at once.
- **Month and week views stopped re-rendering everything on every interaction** — several props were being rebuilt each render, defeating the memoization meant to prevent exactly that.
- **View switches and the view-switcher pill are smooth again.** Switching into month or agenda played the date-change slide on top of the view's own first render, and the pill's sliding selector was measured on the main thread every frame — so both stuttered exactly when the app was busiest. The slide no longer fires on mount, and the selector now animates on the compositor.
- **Deleting a contact now actually deletes it on the server.** The DELETE was never issued, so the contact reappeared on the next sync. Undo still works, before or after the change reaches the server. Fixes [#75](https://github.com/Ivan-Malinovski/calino/issues/75).
- **Contacts work with more than one address book again** — "+ New" appeared to do nothing (the address-book picker was rendering off-screen), the picked book was discarded so contacts landed in the wrong one, and edits to a book outside the first one never reached the server. Fixes [#74](https://github.com/Ivan-Malinovski/calino/issues/74).
- **Events with an end before their start are no longer dropped** from range queries.
- **Pull-to-refresh ignores horizontal swipes**, so paging between months no longer triggers a refresh.
- **Mobile date/time pickers use the native Android picker** in the preview sheet, and no longer leave a dimmed backdrop behind when the app goes to the background.
- Month-change layout shift, split-pane resizing, the grid height transition after first mount, agenda scroll stutter on app start, and mobile week-number alignment.

### Added

- **The event preview is a bottom sheet on mobile.** It used to be a fixed 300px card anchored to the tap point, which landed half off-screen on a phone; it now pins to the bottom edge full width, scrolls its content, and swipes down to dismiss. The desktop popup is unchanged. Fixes [#70](https://github.com/Ivan-Malinovski/calino/issues/70).
- **A haptic feedback toggle** in Settings → General on Android. It's a per-device setting and isn't synced, since the phone that feels sluggish isn't necessarily every phone on your account.

### Changed

- **The AI base URL is now used exactly as you enter it.** Calino used to append `/v1` to whatever you typed, which meant an endpoint that lives somewhere else — a gateway on a subpath, or a different version prefix — couldn't be expressed at all. Enter the full API root, including `/v1`. Existing settings are migrated automatically.
- **Desktop month transitions skip the animation when you navigate rapidly**, so holding the chevron or spinning the wheel doesn't strobe.

## [0.25.1] - 2026-07-25

### Fixed

- **CalDAV/CardDAV sync was broken on Android in 0.25.0** — enabling Capacitor's native HTTP bridge for AI photo import also replaced the WebView's `fetch`, routing cross-origin requests through Android's `HttpURLConnection`, which rejects every WebDAV method (`PROPFIND`, `REPORT`, `PROPPATCH`, `MKCALENDAR`, `MKCOL`, `COPY`, `MOVE`). Sync failed at the first discovery request. Android builds from 0.24.0 and earlier, and all web builds, were unaffected.
- **Sidebar content is now scrollable** when it's taller than the window (a long task list, many calendars). Sections past the bottom were clipped and unreachable.
- **The month+agenda split no longer hides days.** The grid's share of the height is a floor rather than a fixed size, measured from real layout, so a 6-week month can't be squeezed into a scrollbar. Height changes between months are animated.
- **Week numbers respect the setting on mobile.** The ≤500px layout hid the column outright, ignoring the preference.
- **Agenda task checkboxes sit on the right edge of the card on mobile**, in one column down the list.
- **The journal modal was rendering twice** — a second copy sat exactly on top of the first, invisible until the swipe gesture separated them.

### Added

- **Android no longer needs CORS headers on your CalDAV server.** DAV requests now go through a native OkHttp path instead of the WebView, so servers with no CORS configuration at all — including plain `http://` servers on your LAN — work on the phone without a proxy. The CORS requirements in the README still apply to the web app. Self-signed certificates are still rejected (system trust store).
- **Swipe down to dismiss the New Event and journal entry sheets on mobile** — from anywhere on the sheet, not just the top edge, including over the fields once the list is scrolled to the top. Both sheets now slide up as one piece instead of popping in, and the journal sheet sits on the bottom edge so the compose field stays next to the keyboard.
- **The month title and calendar now animate in the direction you navigate** — horizontally on mobile to match the swipe, vertically on desktop to match the scroll. The agenda moves with them, so both panes of the month+agenda split travel together.

## [0.25.0] - 2026-07-24

### Added

- **AI photo-to-event import on Android** — snap or share a photo (flyer, poster, invite) and a vision-capable LLM extracts event details to prefill New Event. BYOK across Anthropic, OpenAI, or any custom OpenAI-/Anthropic-compatible endpoint (auto-detected from an `/anthropic` path segment in the base URL). Three entry points: a camera button next to New Event, Android's native share sheet for images, and a home-screen shortcut that only appears once a key is configured. A full-screen staged overlay and distinct empty-result/error messaging show progress at each step.
- **Onboarding now mentions the Android app** with a link to the [GitHub Releases page](https://github.com/Ivan-Malinovski/calino/releases) — web-only, so people know a native app exists without the link showing up inside the app itself.

### Fixed

- **Agenda-below-month auto-split is now portrait-only**, divider drag position persists across reloads instead of resetting, and the split can be disabled entirely via a new Calendar setting or the command palette. Wide desktop monitors no longer trigger the split just because they're tall. Fixes [#68](https://github.com/Ivan-Malinovski/calino/issues/68).

## [0.24.0] - 2026-07-23

### Added

- **Calino for Android** — a native wrapper (Capacitor) is now available as a signed APK on the [GitHub Releases page](https://github.com/Ivan-Malinovski/calino/releases). Not on Play Store yet, so you'll need to allow "install unknown apps" the first time. Includes home-screen app shortcuts (new event, new task, today), haptics, and a proper native status bar/splash screen.
  - Notification permission is now requested proactively during onboarding (native only), with rationale copy shown first, instead of only reactively via Settings.
  - **If reminders don't fire reliably**, your phone maker is probably killing Calino in the background to save battery — check [dontkillmyapp.com](https://dontkillmyapp.com/) (Xiaomi/MIUI is the worst offender, but Oppo/Realme/Honor/OnePlus and others do this too) and set Calino to "No restrictions" battery mode.
  - Pull-to-refresh on mobile, and tapping a reminder notification now deep-links straight to that event instead of just opening the app.

### Fixed

- **Only the default theme had correct top safe-area insets on Android** — every custom theme's `:root` block hardcoded `--safe-area-top/bottom/right: 0px`, silently overriding the real inset values injected by Capacitor. Removed from all theme files; safe-area insets now apply regardless of theme.
- **Mobile nav pill swipe direction was backwards** — swiping right on the collapsed pill now advances forward through views (month → week → agenda → ...), swiping left goes back, matching the intuitive direction.
- White flash between splash screen and first paint on Android.
- First-run onboarding modal not respecting safe-area insets on mobile; cookie banner no longer shows on Android (no cookies to consent to there).
- CalDAV account defaulting to "Offline" instead of the calendar you just added.
- Several mobile touch/drag fixes: agenda's horizontal swipe being hijacked by vertical scroll, event drag-to-reschedule on touch, post-drag context menu re-triggering or not closing on new drags/resizes, floating pill jumping with the on-screen keyboard.
- Various mobile layout polish: `/year` month grid centering, tasks/journal column spacing and button wrapping, project filter placement in the header, command palette padding.

## [0.23.1] - 2026-07-23

### Added

- **"Go to today" button in the calendar header** — a small calendar icon at the top right jumps back to today, and only appears once you've navigated away from it. Mirrors the "today" cell highlight already used in the month grid, and fades/scales in and out with the date. Complements the existing (but easy to miss) shortcut of tapping the month title.
- **Mobile Settings back-arrow pill and accordion categories** — on `/settings`, the floating pill's leading button now shows a back arrow instead of the hamburger and steps out one level at a time (section → category list → calendar). The mobile category list expands each section inline as an accordion instead of navigating to a separate page.
- **Swipe to switch views on the mobile nav pill** — a horizontal swipe on the collapsed pill cycles through views in the same order as the expanded grid, from any route.

### Fixed

- **Mobile month view swiped two months at a time** instead of one — a duplicate touch handler was double-firing alongside the existing pointer gesture.
- **Floating mobile nav pill was hard to see against the panel background**, especially in light mode — it now has a subtle ink-tinted border in both themes.
- **`/month`'s calendar grid lost its rounded corners and border on mobile**, going edge-to-edge below 500px unlike every other view. It now keeps the same rounded, bordered, inset treatment as `/week` down to the smallest screens.
- **Mobile sidebar overlay washed out instead of darkening** in dark mode — it used a color token that flips to a light value there; now uses one that stays dark in both themes, with a blur added for a proper drawer feel. The drawer itself now scales with viewport width instead of a fixed 250px.

### Changed

- Journal view's "+ New entry" button is now "+ New" on mobile; the tasks view's project filter dropdown moved into the header, right-aligned.

## [0.23.0] - 2026-07-22

### Added

- **Redesigned mobile navigation: a single floating bottom pill** — replaces the old mobile top-switcher and FAB. Consolidates the hamburger menu, view switcher, search/settings, and create actions into one floating pill with three states (collapsed base row, expanded view grid, create drawer). Swipe up on the collapsed pill or down on the grid/drawer to open and close it; a single-finger swipe over the calendar content pages the date, alongside the existing two-finger view-cycle gesture. Content across Month/Agenda/Day/Year/Tasks reserves clearance so the pill never obscures it. Desktop navigation is unchanged.
- **Mobile Settings now lands on a category list** and mounts the same floating nav pill, so its Month/Week/Agenda switcher doubles as a way back to the calendar. Fixes a bug where a later media query silently re-hid the mobile back button once the category-list state existed.

### Fixed

- **Mobile floating nav pill no longer hides Month/Week/Agenda off the base views** — those three buttons used to disappear on any other route (e.g. `/settings`, `/year`, `/day`), leaving only the "..." button and a duplicate Month/Week/Agenda selector buried inside its expanded menu. The buttons now stay visible everywhere, the "..." button is highlighted instead of them when you're off a base view, and the redundant duplicate selector in the expanded menu is gone.
- **Expanded "..." menu could highlight the wrong view** — the highlighted tile was derived from state that doesn't reset on non-calendar routes, so e.g. `/settings` could still show "Agenda" highlighted from whatever view you'd last visited. It's now derived from the actual route.
- **Settings mobile header alignment** — section title size now matches the calendar nav title, the dead (unused) section dropdown is removed, and the back button/title/content spacing lines up with the calendar nav pill.

### Changed

- **`scripts/release.sh` now works with Podman, not just Docker** — the script's `docker` calls only worked in an interactive shell where a `docker=podman` alias could expand; its own non-interactive shell never saw it, so every Docker step failed on Podman-only machines even with Podman running. It now detects whichever engine is actually available. The Dockerfile's base images are also fully-qualified (`docker.io/library/...`) to avoid Podman's short-name resolution prompt.
- Removed the `design_handoff_navigation/` prototype directory — the nav redesign it documented has already shipped.

## [0.22.7] - 2026-07-18

### Added

- **Native time picker on mobile** — the event/task form now shows the OS wheel picker (`<input type="time">`) on mobile instead of the typeable `TimeInput`, making time selection faster on touch devices. This now covers the task form's "Due time" field as well, which was still using the typeable input. Closes [#56](https://github.com/Ivan-Malinovski/calino/issues/56).

### Fixed

- **Changing an event's start time now preserves its duration** — shifting a start time forward or backward now shifts the end time by the same amount rather than blindly adding 1 hour. The previous logic caused events to unexpectedly grow or shrink when their start was edited. Closes [#60](https://github.com/Ivan-Malinovski/calino/issues/60).
- **Task-form "Completed" row no longer wraps awkwardly on mobile** — the checkbox and due-mode segmented control are now stacked vertically on small screens so the long-segment tabs ("Due date and time" / "Date only" / "No due date") don't squeeze the checkbox off-screen. Closes [#59](https://github.com/Ivan-Malinovski/calino/issues/59).
- **Start and End no longer share a line on mobile** — the two date/time groups stack vertically below 768px, so neither pair is squeezed too narrow to read.
- **Event modal control sizing** — every input and dropdown in the modal now shares one height (32px desktop / 44px mobile) so rows like "Due date / Due time / Priority" line up. The calendar picker previously used a near-duplicate style that left it visibly shorter than its neighbours.
- **Dropdown chevrons sat flush against the field edge** — the modal's selects now draw the same custom chevron as the Settings selects, inset from the border instead of using the browser's built-in arrow, whose position can't be controlled portably.
- **"Add subtask" sat above the Parent task field instead of beside it** — it's now on the same line, aligned to the select's height.
- **"Due time" field width** — narrower than "Due date" on desktop, and sized to its own content on mobile, where the native time input's clock indicator needs the extra room.
- **"Add subtask" label sat below centre** — the button's inherited vertical padding fought its fixed height; the label is now centred at any height.
- **Settings toggles dropped onto their own line on mobile** — the mobile layout stacked every settings row, which suits a full-width dropdown but wasted a line on a 44px switch and separated it from its label. Toggle rows now stay horizontal; rows with wide controls still stack.
- **Category color picker hid most of the palette** — the add-category form offered 6 of the 13 colors and the edit form 8, with no way to reach the rest since the strip didn't scroll or wrap. The full palette now wraps onto its own line within the row, with larger swatches on mobile. Closes [#58](https://github.com/Ivan-Malinovski/calino/issues/58).
- **Cramped task list top bar on mobile** — the task counts now read as "N active" over "N done" on two lines, which frees enough width to keep them, the filter tabs, and the "Add" button on a single row without the button pressing against the screen edge. "completed" is shortened to "done" in the count only; the filter tab still reads "Completed".

## [0.22.6] - 2026-07-18

### Added

- **Delete "This and following events" on a recurring series** — the delete dialog for a recurring event now offers a third option alongside "This event" and "All events", removing the selected occurrence and every one after it while leaving earlier occurrences intact. Works across timed, all-day, and sub-daily recurrences. ([#54](https://github.com/Ivan-Malinovski/calino/pull/54), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Type compact times in event forms** — the time field now accepts a bare digit string like `930` or `1400` and expands it to `9:30` / `14:00`, so you don't have to type the colon. ([#55](https://github.com/Ivan-Malinovski/calino/pull/55), thanks [@gbPagano](https://github.com/gbPagano)!)

### Fixed

- **Recurring events shared across CalDAV resources no longer corrupt each other on sync** — editing one occurrence could bleed into sibling series stored in the same resource; masters and overrides are now serialized atomically, detached/cancelled instances are preserved, timed `EXDATE` values are matched exactly, and categories survive an occurrence edit. ([#54](https://github.com/Ivan-Malinovski/calino/pull/54), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Settings → Appearance layout cleanup** — the Light/Dark/System mode picker now uses the same "label, then a row of cards" layout as the theme palette pickers below it, instead of being crammed into the right side of a row with a large empty gap. The palette grids are aligned with the rest of the panel (they previously bled slightly to the left), and section dividers now sit between groups so each heading reads as belonging to the cards beneath it.
- **Cramped "Back" button on mobile settings** — the chevron sat flush against the button's left edge; it now has even internal spacing.
- **Default Duration dropdown was too wide** — it stretched far past its short options ("15 min", "Custom…"); it's now sized to its content, which also leaves room for the inline minutes field when "Custom…" is selected.

## [0.22.5] - 2026-07-16

### Fixed

- **CalDAV settings sync now works on servers that don't use a `d:` XML namespace prefix (e.g. Fastmail)** — `discoverSettingsCalendar`/`fetchSettingsEvent` parsed WebDAV multistatus responses with regexes hardcoded to a literal lowercase `d:` prefix; since WebDAV namespace prefixes are arbitrary per spec, servers that emit a different prefix (or none) made calendar/event discovery silently fail even after the settings calendar had already been created. Parsing now goes through `DOMParser` with namespace-aware lookups instead. Closes [#52](https://github.com/Ivan-Malinovski/calino/issues/52).
- **Settings sync failures are no longer silent** — a failed push or auto-discovery only set internal error state, visible solely in the settings panel's inline text. Both now also surface an error toast, so a sync problem is never invisible.

## [0.22.4] - 2026-07-15

### Added

- **Configurable map provider for event locations** — event locations opened Google Maps unconditionally; Settings → Calendar now has a "Map Provider" option covering Google Maps, Apple Maps, OpenStreetMap, mapy.com, or a generic `geo:` link for device-default apps like OsmAnd or CoMaps. Closes [#48](https://github.com/Ivan-Malinovski/calino/issues/48).
- **Swipe left/right to change month** — month view already supported swiping up/down; it now also supports the horizontal swipe most calendar apps use, on both touch gestures and trackpad/touch input. Closes [#47](https://github.com/Ivan-Malinovski/calino/issues/47).
- **Optional week numbers in the sidebar mini calendar** — Settings → Calendar has a new "Show Week Numbers in Sidebar" toggle (off by default) that adds ISO week numbers next to each row of the mini calendar, also reachable from the command palette. Closes [#49](https://github.com/Ivan-Malinovski/calino/issues/49).
- **Custom color picker for categories** — pick any color for a category, not just the preset swatches. ([#51](https://github.com/Ivan-Malinovski/calino/pull/51), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Catppuccin theme with configurable accents** — a new Catppuccin (Mocha) theme option alongside a configurable accent color. ([#50](https://github.com/Ivan-Malinovski/calino/pull/50), thanks [@gbPagano](https://github.com/gbPagano)!)

### Fixed

- **Mobile split-view day panel now stays in sync with the sidebar** — the bottom day panel in month view's mobile split layout tracked its own local state instead of the shared current date, so picking a day in the sidebar while another day was already open had no effect. Closes [#46](https://github.com/Ivan-Malinovski/calino/issues/46).

## [0.22.3] - 2026-07-13

### Added

- Pick a calendar's color from a palette or a custom picker — the sidebar's calendar color dot now opens a small picker with five preset colors plus a full custom-color swatch, instead of cycling through colors one click at a time. Changing the color of a CalDAV-linked calendar also pushes the update to the server. (#40, thanks [@gbPagano](https://github.com/gbPagano)!)

### Fixed

- Deletions from another CalDAV app now sync to Calino — deleting an event, task, or an entire calendar in another CalDAV client (e.g. DAVx5, Fossify)
  wasn't propagating: the item just stayed around in Calino indefinitely. Calino now compares the full server listing against what's stored locally and
  removes anything no longer present, while protecting any of your own pending edits and refusing to delete anything if the server's listing comes back
  incomplete or fails to parse — so a flaky sync can't wipe out your calendar. Closes #39. (#41, thanks [@gbPagano](https://github.com/gbPagano)!)
- Recurring events sync reliably with Radicale and similar servers — creating, updating, or deleting an individual instance of a recurring event could
  fail on some CalDAV servers because of unsafe characters in the generated filename; filenames are now consistently encoded. (#45, thanks [@gbPagano](https://github.com/gbPagano)!)
- Changing an event's start date keeps its original duration — moving the start date of an overnight event (e.g. 11pm–1am) forward could push the end time
  before the start time, silently disabling Save. The end date now shifts by the same number of days as the start date, preserving the event's span. Closes
  #44.

### Contributors

Thanks to [@gbPagano](https://github.com/gbPagano) (Guilherme Pagano) for three more contributions this release — a new color picker, CalDAV deletion sync, and Radicale compatibility
  fixes.

## [0.22.2] - 2026-07-12

### Added

- **Ctrl/Cmd+drag to duplicate an event** — hold Ctrl (or Cmd on Mac) while dragging an event and it copies instead of moves: the original stays put, the card you're dragging shows a duplicate badge, and dropping it creates the copy at the new time/day. Works in Week, Day, and Month view, including all-day and multi-day events.
- **Ctrl/Cmd+click to duplicate an event** — a one-click shortcut for the existing right-click → Duplicate action.

### Fixed

- **Settings sync now actually applies on a fresh device** — settings were being written under a per-instance UID (`calino-settings-<uuid>`), so a second device signing into the same CalDAV account could never find them. The auto-discovery branch silently fired a misleading "Settings sync enabled" toast while no settings were applied. The UID is now the literal `calino-settings` (safe because the event lives in its own dedicated calendar collection), and the success toast is gated on whether we actually pulled and applied a remote payload vs. just discovered an empty collection.
- **Privacy Policy page is scrollable on mobile** — the page had no internal scroll container, so on narrow/short viewports the lower sections were clipped with no way to reach them.
- **Privacy policy accuracy corrections** — the CalDAV credential storage bullet now describes it accurately as obfuscation (a key shipped in the app) rather than encryption, and the CORS proxy section now discloses that the full request URL is visible to the proxy — not just the server hostname — since some CalDAV servers embed your username in the path.

## [0.22.1] - 2026-07-12

### Added

- **Delete individual duplicate-UID events from Data Issues** — when a duplicate-UID collision is detected (bulk-copied CalDAV resources that illegally share a UID), each conflicting resource now has its own Delete button, so you can remove a specific one instead of only dismissing the whole report.

### Fixed

- **A recurring event mirrored into more than one CalDAV collection no longer shows up twice** — the same UID appearing in a second collection on the server (e.g. a scheduling/aggregate calendar alongside the real one) was being added as a duplicate entry instead of being recognized as the same event.

## [0.22.0] - 2026-07-12

Subscribe to any `.ics`/`webcal://` feed as a read-only calendar, plus task-hierarchy and CalDAV compatibility improvements from our first outside contributor, a smoother agenda sidebar, and a round of journal, command palette, and sidebar fixes.

### Added

- **Webcal / .ics calendar subscriptions** — add a read-only calendar from any `webcal://` or `https://…ics` URL (holiday calendars, sports schedules, a shared Google/Outlook feed's public link). Calino fetches and parses it on a schedule you choose (15 min to 24 hr) and keeps it in sync; events from a subscription can't be edited, moved, or deleted in Calino since they belong to the source feed. Subscribe from the sidebar's **+** menu or from Settings → Sync, where existing subscriptions can be renamed, resynced on demand, or removed. Closes an item that's been on the roadmap since 0.20.0.
- **Self-hosted webcal subscriptions in `calino.config.json`** — self-hosters can now preconfigure `.ics` subscriptions the same way as CalDAV accounts: encrypt the URL with a master password (via the `/setup` wizard or `scripts/encrypt-password.mjs --webcal-url`) and it auto-subscribes for every user who unlocks with that password. See `docs/SELF_HOSTED_CONFIG.md`.
- **Tasks without a due date can be created from the UI** — Calino already rendered undated tasks in their own "No due date" section, but the task composer always required a date, so there was no way to create one. ([#32](https://github.com/Ivan-Malinovski/calino/pull/32), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Drag a task onto another to nest it as a subtask** — dropping a task anywhere that isn't over another task row promotes it back to the top level, with a subtle inset-ring hint while dragging. Parent rows with hidden children show a subtask-count badge, and completing a parent completes its descendants too.

### Changed

- **CalDAV calendars only show where they're usable** — the calendar picker in the event modal now only lists calendars that support events when creating an event, and only ones that support tasks when creating a task; the Tasks view hides tasks from calendars that don't have tasks enabled. Calino also rediscovers calendars (and their capabilities) on every sync and after a reload, so a calendar added on the server shows up without reconnecting the account. ([#30](https://github.com/Ivan-Malinovski/calino/pull/30), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Journal entries are easier to edit** — a pencil icon now appears on hover/focus to enter edit mode (previously required a double-click or keyboard shortcut), and clicking anywhere on the entry row works too.
- **Command palette** — added a "Toggle Contacts" command and direct navigation to the Tasks view; search now uses plain substring matching on label/keywords/description instead of `cmdk`'s fuzzy filter, which was matching unrelated commands.
- **Sidebar task count includes all future tasks**, not just the next 7 days.

### Fixed

- **Time format preference applies in event and task forms**, undated tasks no longer show up in date-based schedule views, and a `PRIORITY:0` from a CalDAV server is now correctly treated as "no priority" rather than "highest priority". ([#33](https://github.com/Ivan-Malinovski/calino/pull/33), thanks [@gbPagano](https://github.com/gbPagano)!)
- **Journal's click-outside-to-close** no longer fights with React's render timing (removed in favor of Escape/Close, matching the event modal's behavior).
- **Compact all-day event pills with a location** no longer show a stray "·" separator where the (hidden) time and location used to be.
- Native selects, dropdowns, dates, and times now follow the dark theme consistently, and the category filter no longer requires a hover to open (it's click-to-expand, keyboard- and touch-friendly).

### Contributors

Thanks to [@gbPagano](https://github.com/gbPagano) (Guilherme Pagano) for their first contributions to Calino — three PRs covering CalDAV calendar/task capability handling, subtask support, due-date-optional task creation, and several sync-compatibility fixes. 🎉

## [0.21.0] - 2026-07-09

Tasks now appear on the Week and Day timelines, dragging events is precise to the quarter hour, and a round of fixes for issues you reported.

### Added

- **Test connection and edit your CalDAV accounts** — each account in Settings → Sync now has a **Test** button that checks the connection and reports what went wrong (a wrong password, a wrong URL, or a server that won't allow the request), and an **Edit** button to change the account name, server URL, proxy, username, or password without disconnecting and starting over. Leave the password blank to keep the current one. If you change the server URL or username, Calino re-fetches the calendars for the new account, keeping the colors and visibility of any that carry over. ([#24](https://github.com/Ivan-Malinovski/calino/issues/24))
- **Timed tasks show up on the timeline** — a task with a due time now renders as a pill at that time in Week and Day view, instead of only living in the all-day row. Tasks due at the same time sit side-by-side rather than stacking on top of each other, and the due time is no longer repeated on the card itself now that its position says it.
- **15-minute drag precision** — dropping an event now snaps to the nearest quarter hour, so an event can finally land on 9:45–10:45. Previously a drop resolved only to the hour of the cell you released it over. While you drag, a preview band marks exactly where the event will land, sized to its real duration. Moving an event that started off-grid cleans up its start time.

### Changed

- **Adding a calendar is faster and can't double-add** — the Add Calendar dialog used to test the connection first and then connect, doing the same round-trip twice before anything was saved. It now just connects, reporting the same errors and hints if it can't. While it works, the button shows a spinner and "Saving…", so a double-tap can no longer add the same calendar twice.

### Fixed

- **Calendars with duplicate UIDs no longer scramble** — if your server stores several independent events that share one unique ID (invalid, but produced by some clients and accepted by servers like Baikal), Calino used to collapse them into one: only one of them rendered, events jumped onto another event's date, and the calendar looked different on every refresh. Calino now detects the collision, keeps one event deterministically so rendering is stable, and lists the affected events under Settings → Data Issues with an explanation of how to fix them on your server. Recurring events with exceptions are unaffected. ([#22](https://github.com/Ivan-Malinovski/calino/issues/22))
- **Categories flyout stays open long enough to use** — the category picker opened on hover and vanished before you could click anything, especially when your pointer crossed the gap between the trigger and the menu. It now has a short close delay and the gap no longer counts as leaving. ([#23](https://github.com/Ivan-Malinovski/calino/issues/23))
- **Theme toggle is back on mobile** — the Auto → Light → Dark toggle added for desktop was missing on small screens. Quick settings now live behind a sub-button next to Settings on the mobile action button. ([#26](https://github.com/Ivan-Malinovski/calino/issues/26))
- **Task checkboxes are tappable** — the checkbox on a task pill was a 15px target sitting under the card's drag layer, so taps usually hit the event body and opened it instead of ticking the task. The tap area is now roughly 27px and sits above the drag layer, while staying small enough not to catch a stacked neighbour's checkbox. ([#25](https://github.com/Ivan-Malinovski/calino/issues/25))
- **Multi-day events stay on one line across their span** — a multi-day event's pill could step up or down a row partway through its span, because each day cell sorted its events independently. Spanning events are now assigned a lane once and hold that row in every cell they cover. The `+N more` count is unaffected.
- **Tasks in Week view render as cards** — timed task cards were being positioned in the time grid as though they were events; they now render like they do in Month view.
- **Recurring all-day events are clickable in month view** — clicking a recurring all-day card in /month used to do nothing: the card _looked_ clickable (pointer cursor, no drag handle) and the click reached the card's handler, but the preview popup never appeared. All-day instance ids are encoded as `master-2024-03-15`, while `extractOriginalEventId` only matched the full-timestamp form used for timed events, so the preview lookup silently resolved to undefined. The lookup now also matches the date-only suffix, and the click opens the preview → modal as expected.

### Technical

- **Build works again** — `CalDAVConnectionError` was using TypeScript's parameter-property syntax (`public readonly hint?: string` in the constructor) which the tsconfig's `erasableSyntaxOnly` flag rejects, so `pnpm build` (and the release script) failed with TS1294 on this file. The field is now declared explicitly and assigned in the constructor. Runtime shape is unchanged; existing tests still pass.

## [0.20.1] - 2026-07-08

A small patch of theming and dark-mode fixes.

### Fixed

- **Mobile day selection now respects your theme** — the selected day in the sidebar mini-calendar used the default (brown) accent instead of your active theme's color on non-default themes. It now derives its highlight from the current theme, so custom themes look right too. ([#20](https://github.com/Ivan-Malinovski/calino/issues/20))
- **No more tap-highlight flash on mobile** — tapping buttons and links no longer shows the browser's default gray/blue overlay. The highlight color is now a themeable token if you want it back. ([#21](https://github.com/Ivan-Malinovski/calino/issues/21))
- **Dark-mode color leaks** — fixed several spots that fell back to light-mode colors in dark mode: the Add Calendar connection-hint box, Year-view hover states, and the contacts tag-filter chip.

## [0.20.0] - 2026-07-08

A large audit-driven release: security hardening, iCalendar compliance for strict CalDAV servers, a full accessibility pass, major performance work, a new 3-day view, and a round of animation and connection-reliability polish.

---

### 👤 User-facing

Things you'll actually notice using Calino.

**New**

- **3-day view** — a new zoom level between Day and Week, with a resizable agenda sidebar that now persists across every view.
- **3-state theme picker** — the quick-settings theme toggle cycles Auto → Light → Dark, so you can return to "follow system" without opening the settings page. It now sits at the top of the quick-settings dropdown with clearer mode icons.
- **Keyboard shortcuts help modal** — press `?` anywhere to see every shortcut; Escape closes it.
- **Deep-link support** — links like `?date=2026-07-08&event=<id>` open the right day and event.
- **Empty states** — Agenda, Tasks, and the sidebar calendar list show a helpful message and action button instead of blank space.

**Improved**

- **More reliable connections** — Fastmail and other providers that used to 404 during setup now connect: Calino auto-expands provider URLs, tries the `caldav.` subdomain, and follows cross-domain redirects.
- **Missed reminders catch up** — if your tab was asleep and missed a reminder, the next active visit fires anything from the last 12 hours that was never shown.
- **Smoother, faster calendar** — event layout uses an O(n log n) sweep-line (was O(n³)), window resizing is frame-rate throttled, search index rebuilds run during idle time, and Agenda grouping is O(N). Busy calendars render noticeably faster.
- **Polished animations** — refined enter/exit transitions for events and the view-switcher menus, faster fade-outs, and full reduced-motion support. The event you're actively dragging no longer animates out from under you.
- **Saving feedback** — the event modal shows a spinner and "Saving…" label while a save is in flight, and rapid clicks can no longer create duplicate events.
- **Recurring events are safer to touch** — drag-and-drop and resize are disabled for recurring events, preventing accidental one-off edits to a series.
- **Better sync with strict servers** — RRULE, EXDATE, RECURRENCE-ID, and VALARM now use correct value forms (VALUE=DATE for all-day, matching TZID for timezone-aware events), so Radicale, iCloud, and Google Calendar accept edits cleanly. Task status/percent-complete round-trip faithfully, and day/week-duration reminders are preserved.
- **Lossless ICS export** — exporting `.ics` keeps recurrence rules, exceptions, reminders, and all-day date forms.
- **Accessibility pass** — icon-only buttons get `aria-label`s, the onboarding modal traps focus and honors Escape, the error dialog is themed, and iOS PWA gets safe-area insets.
- **Smaller papercuts** — end-before-start validation in the event modal, a toast when notification permission is denied, "Go to Today" that stays correct across midnight, todo-composer text carried into the modal, and rounder `/tasks` & `/journal` selectors.

**Security fixes you benefit from**

- Patched high-severity CVEs in `react-router-dom` and `vite`.
- The bundled CORS proxy no longer forwards Authorization headers to arbitrary hosts, no longer echoes a wildcard origin when allowed origins are set, and no longer leaks fetch errors.
- The service worker validates event IDs before using them in navigation URLs.
- Settings are no longer wiped during an app data migration.

---

### 🤓 Technical

For the curious — the interesting bits under the hood.

- **Rendering** — `eventPositioning` rewritten as a sweep-line with a tight `totalColumns` scan; range/version counters drive the memoization deps so recomputes only happen on real changes.
- **Animations** — `AnimatePresence` uses `initial={false}`; a shared `eventAnimations` helper centralizes the reduced-motion pattern and skips exit animation for the actively-dragged element. Conditional wrappers removed to keep keys stable across renders.
- **CalDAV discovery** — `discovery.ts` gained provider-URL expansion, `caldav.` subdomain fallback, and cross-domain redirect handling, with ~200 lines of new tests.
- **iCalendar adapter** — correct VALUE=DATE / TZID emission, VTODO STATUS + percent-complete + COMPLETED preservation, VALARM day/week durations, multibyte-safe line folding, and settings-event serialization with proper folding/escaping. Round-trip tests cover TZID, RRULE WKST/BYSETPOS, and VTODO.
- **ETag handling** — create/update now capture the server URL and ETag (including etag-on-create recovery) so the next sync doesn't drop edits.
- **State** — Zustand migrations merge persisted state over defaults rather than discarding unknown keys; `partialize()` keys and calendar positions survive version bumps. `safeLocalStorage.clear()` sweeps both `calino-` and `calino_` prefixes.
- **Proxy** — `https://`-only scheme validation, restricted header allowlist, an SSRF denylist, generic error responses.
- **Types/routing** — `'3day'` added to `VIEW_ROUTES` and the settings store; per-BYDAY field renamed `bySetPos → byDayOrdinals`.
- **Infra** — service worker cache bumped to `calino-v7`; Docker Caddy request-body limit raised 1 KB → 1 MB; dev server defaults to `localhost`; e2e (Playwright) infra + specs for drag-disabled recurring events, animation, and month delete; `pnpm lint` at 0 errors; `tsc -b` project-reference type errors fixed.

### Known Limitations

- **All-day reminders fire N minutes before midnight the day before** — this matches the iCalendar spec (reminders are relative to DTSTART). The 12-hour catch-up pass (see above) covers the common case where the tab was inactive, but reminders older than 12 hours won't fire.
- **App-level encryption is obfuscation, not security** — credentials in localStorage are encrypted with a key bundled in the app. Anyone with the JavaScript bundle can derive the same key and decrypt stored CalDAV credentials. For stronger protection, use the master-password setup wizard (`/setup`), which derives the encryption key from a user-supplied password that never leaves the device.

### Deferred (roadmap)

- Recurrence preview before saving changes
- Periodic remote pull / background sync
- Install-prompt UX (beforeinstallprompt)
- Conflict-resolution UI for "ask" sync mode
- Saved searches
- Hourly, minutely, and secondly recurrence frequencies
- Subtasks
- Email reminders
- Internationalization (i18n)
- Invitations and RSVP
- share_target PWA
- Periodic background sync

## [0.18.0] - 2026-07-05

### New Features

- **Undo and redo** — made a change you didn't mean to? Undo and redo now work across event edits, moves, deletes, and calendar changes, so you can step back and forward through your recent actions.
- **Live "now" line** — day and week views now show a red line marking the current time, with a time label that updates as the day goes on.
- **Type dates right into the title** — when creating an event, natural phrases like "lunch tomorrow at 1" or "dentist next friday" are recognized inline and fill in the date and time for you.
- **Smarter defaults** — Calino learns from your habits: recurring event names now pre-select the calendar and duration you usually give them.
- **Jump to a week from the year view** — ISO week numbers in the year view are now clickable and take you straight to that week.
- **Two-finger swipe between views** — swipe horizontally with two fingers on a touchscreen to move between calendar views.
- **More control over reminders** — task reminders now have real on/off toggles, and events can carry multiple reminders.

### Improvements

- **App keeps running if one part hiccups** — each major area now has its own safety net, so a problem in one view no longer takes down the whole app; you'll see a gentle notice if a background sync fails.
- **Better keyboard and screen-reader navigation** — arrow keys move across the month grid, a single Tab enters it, modals keep focus inside them, and Esc dismisses event previews.
- **Faster rendering** — month, week, and day views redraw more efficiently, especially on busy months.
- **Simpler sync settings** — removed the auto-sync toggle from settings in favor of consistent background syncing.

## [0.17.1] - 2026-07-04

### New Features

- **More events get automatic icons** — added icon matching for bouldering (mountain), meditation and mindfulness (gym), and cleaning/chores (laundry).
- **Self-hostable CORS proxy** — if your CalDAV server can't send CORS headers, you can now run Calino's own lightweight proxy instead of relying on Cloudflare or editing your reverse proxy. If you already run Calino with Docker, enable it alongside the app with a single command (`docker compose --profile proxy up -d`) and point the Proxy URL in settings at it. It can also run standalone or as a Cloudflare Worker.

### Bug Fixes

- **Settings sync behind a CORS proxy** — the documented proxy configuration was missing the WebDAV methods (`MKCOL`, `COPY`, `MOVE`) that settings sync needs, and didn't follow `.well-known` redirects, so discovery and settings sync could fail. The bundled/hosted proxy and the docs now include everything required.

## [0.17.0] - 2026-07-01

### New Features

- **Automatic event icons** — events now show a small icon matched to their title: a coffee cup for "Coffee with Sam", a mountain for "Morning hike", a dumbbell for "Gym", and so on across dozens of everyday categories (meetings, calls, travel, meals, appointments, shopping, and more). Icons appear on full-size event cards and in the event preview. Turn them on or off under Settings → Appearance → "Event icons".
- **Anniversary reminders for contacts** — anniversaries stored on your contacts now appear as recurring reminders on your calendar, so you won't miss them.
- **Tap the header to jump back to month view** — clicking the date title in the header now takes you back to month view from anywhere else in the app. When you're already in month view, it still jumps to today.

### Bug Fixes

- **No more false sync errors when offline** — Calino no longer shows sync-failure notifications while you're offline; it waits until you're back online.
- **Multi-day event dragging lands correctly** — dragging a multi-day event in month view now drops it on the right dates instead of being offset.
- **Cleaner agenda locations** — event locations in the agenda no longer show up as a blue underlined web link; they now read as normal themed text (and are still tappable to open in Google Maps).
- **View switcher no longer starts misaligned** — the highlighted pill in the Month/Year/Week view switcher occasionally appeared shifted to the left on load; it now lines up correctly and re-aligns after fonts load or the window resizes.
- **Custom theme switching** — switching between custom themes now updates correctly.

### Improvements

- **Smoother calendar views** — more consistent open/close animations, multi-day events highlight across all their days on hover, and indented event fragments line up correctly in month and week views.

## [0.16.3] - 2026-06-30

### New Features

- **Event locations open in Google Maps** — an event's location is now a tappable link that opens the address directly in Google Maps.

### Bug Fixes

- **Calendar renaming now sticks** — renaming a synced (CalDAV) calendar could silently snap back to the old name if the server rejected the change. Your rename is now kept locally and the server is updated in the background; if the server refuses, you get a notice instead of losing the new name.
- **Deleted events no longer reappear** — an event you deleted could linger locally after the deletion was retried and succeeded on the server. It's now properly removed.
- **Month view shows all visible events** — events landing on the trailing/leading days of adjacent months (the greyed-out days that fill out the month grid) were missing and now show up again.
- **Search stays current after sync** — search results no longer show stale matches after a background sync; the index refreshes so results reflect your latest events.

### Improvements

- **Faster calendar views** — month, week, and day views render noticeably faster, especially on months with many recurring events.
- **Faster sync** — syncing accounts with large numbers of events is quicker.
- **Smoother event previews** — hovering to preview an event no longer re-renders the entire event list.
- **Cleaner location links** — location links no longer carry a permanent underline.

## [0.15.2] - 2026-06-20

### Bug Fixes

- **CalDAV URL discovery** — server URL input is now respected. Uses RFC 6764 `.well-known/caldav` discovery instead of hardcoded `/dav.php`. (#11)
- **Broken events** — events with start > end are now stored instead of silently dropped. New "Data Issues" tab in Settings shows and lets you fix/delete them.
- **Spanning day pills** — multi-day events in month view connect properly into one visual pill again.
- **Bauhaus theme** — fixed component overrides not matching (missing descendant combinator in selectors), event card left border, view switcher indicator height/position.
- **Brutalist theme** — fixed Today/AddTask border-radius, modal Save button styling, dark mode white borders toned down.

### Improvements

- **Theme system** — extracted `--view-switcher-indicator-height`, `--modal-card-border`, `--modal-save-shadow` variables to reduce theme override duplication.
- **View switcher indicator** — shared `data-component` between CalendarHeader and TodoView so one theme rule covers both.
- **Removed flaky `barrelExports` test** — redundant with TypeScript compilation.

## [0.15.0] - 2026-06-19

### New Features

- **Theme system** — choose independent light and dark themes in Settings → Theme. Switch between Light, Dark, and System modes. System mode automatically follows your OS preference.
- **9 new themes** — Slate (dark), Mist (light/dark), Mist Green (light/dark), Xiaohongshu (light/dark), Bauhaus (light/dark), Brutalist (light/dark)
- **Theme preview cards** — visual color swatches in settings show each theme's palette at a glance
- **Custom theme template** — create your own theme by dropping a `.css` file into `public/themes/`. A comprehensive template with all CSS variables and data-component selectors is included. See [docs/THEMING.md](./docs/THEMING.md) for the full guide.

### Improvements

- **Event preview popup** — frosted glass backdrop, accent-colored hover states, cleaner shadow
- **Event modal** — refined double-bezel shadow, removed accent color band for a calmer look
- **Multi-day events** — improved fragment rendering in week and day views with consistent styling
- **Settings UI** — new theme selector grid with live preview cards, cleaner toggle switches

### Internal

- Comprehensive CSS variable token system (97 variables) for full theme control
- `data-component` attributes on all major UI elements for theme targeting
- `data-theme-id` attribute on `<html>` for scoped component overrides
- Theme template with documented CSS variables, data attributes, and examples
