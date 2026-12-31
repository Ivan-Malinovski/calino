# Self-Hosted CalDAV & Webcal Configuration

## User Guide

### What is this?

Calino can load CalDAV accounts and webcal subscriptions from `calino.config.json`.
The setup wizard encrypts the credentials and private URLs by default.

| What you need | Which option to use |
|---|---|
| One Docker user with one sign-in password | [Download a Compose file](#single-user-docker-quick-start) |
| A shared file or separate files for each user | [Download encrypted JSON](#separate-json-export) and [mount the directory](#docker-compose-example) |
| A calendar on a wall display or in Glance | [Open the dashboard view](#dashboard-view) with your existing configuration |
| A display with a new browser profile after each restart | [Check the risks of plaintext credentials](#plaintext-credentials-for-unattended-displays) |

For a new Docker installation, load the file at runtime. You can then replace
the file without a new image. Static sites can use an [encrypted file at build time](#build-time-compatibility).

### Single-user Docker quick start

1. Open `/setup`.
2. Add your accounts or feeds.
3. Select **Next**.
4. Enter a strong, unique password of at least 12 characters.
5. Enter the same password in **Confirm Password**.
6. Select **Download Compose file**.
7. Save `compose.yaml` in its own folder.
8. Run `docker compose up -d` in that folder.
9. Open `http://localhost:8080` on the Docker host.
10. Sign in with the password from step 4. Calino also uses it to unlock the encrypted file.

The export needs Docker Compose 2.23.1 or newer and a Calino image that supports the Compose quick start. It contains the encrypted config and a password hash, so there are no separate files or environment variables to set. Keep the file private. Calino does not save the sign-in password in browser storage. The generated port listens on localhost. Use an HTTPS reverse proxy if you need to reach it from another device.

Here is what a generated `compose.yaml` looks like for one webcal subscription,
with the hash and encrypted values replaced by placeholders:

```yaml
services:
  calino:
    image: "${CALINO_IMAGE:-ghcr.io/ivan-malinovski/calino:latest}"
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      CALINO_CONFIG_QUICK_START: "true"
      CALINO_CONFIG_AUTH_USER: "calino"
      CALINO_CONFIG_AUTH_ALGORITHM: "argon2id"
      CALINO_CONFIG_AUTH_HASH: "$$argon2id$$v=19$$m=47104,t=1,p=1$$<salt>$$<hash>"
    configs:
      - source: calino_config
        target: /calino/calino.config.json
    restart: unless-stopped
configs:
  calino_config:
    content: |-
      {
        "version": 1,
        "accounts": [],
        "webcalSubscriptions": [
          {
            "name": "Holidays",
            "url": {"ciphertext": "<encrypted URL>", "iv": "<iv>", "salt": "<salt>"},
            "refreshIntervalMinutes": 60
          }
        ],
        "unlockWithSignIn": true
      }
```

Use the file downloaded from `/setup`. Compose passes the inline JSON to the
container at `/calino/calino.config.json` and turns each `$$` into a literal `$`.
`CALINO_IMAGE` is an optional override for choosing another compatible image
or tag. If host port 8080 is in use, change the middle number in the port
mapping (for example, `127.0.0.1:8081:8080`) and open the corresponding port.

To replace the config, generate a new Compose file and rerun `docker compose up -d`. If you edit only the inline config by hand, use `docker compose up -d --force-recreate`. For independent sign-in and encryption passwords, multiple users, or JSON updates without recreating the container, use the separate JSON export below.

### Separate JSON export

Use this procedure for an encrypted file. The wizard runs in your browser.
**Test Connection** sends the credentials to the server through the selected connection.

1. Open `/setup` on a Calino server that you trust.
2. Enter the server URL, username and password for the first CalDAV account.
3. If necessary, add the gateway headers under **Connection settings**.
4. Select **Test Connection**.
5. Select **Add Account**.
6. Repeat steps 2 to 5 for each additional account.
7. For each subscription, enter a name and a calendar URL.
8. Select **Add Subscription** for each feed.
9. Select **Next**.
10. Enter a strong, unique master password.
11. Enter the same password in **Confirm Password**.
12. Select **Generate Config**.
13. [Mount the directory](#docker-compose-example) on the Docker host.
14. Configure access to the file.
15. Give the master password only to authorized users.

For feeds only, start at step 7 after you open the wizard.
The file contains both arrays, even if one is empty. The wizard encrypts the
header values. The CLI has no option for custom headers.

### Quick Start (CLI)

If you prefer the command line or need to automate config generation:

**1. Encrypt your CalDAV password (or a webcal URL):**

```bash
# CalDAV account
node scripts/encrypt-password.mjs --master "choose-a-master-password" --url "https://caldav.example.com/dav.php" --username "your-username" --password "your-caldav-password"

# Webcal subscription
node scripts/encrypt-password.mjs --master "choose-a-master-password" --webcal-url "https://example.com/calendar.ics" --name "Holidays" --refresh-minutes 1440
```

Each command outputs a JSON blob. Keep the master password safe — you'll share it with users.

**2. Create `calino.config.json` in the project root:**

```json
{
  "version": 1,
  "accounts": [
    {
      "name": "Personal",
      "url": { "ciphertext": "...", "iv": "...", "salt": "..." },
      "username": { "ciphertext": "...", "iv": "...", "salt": "..." },
      "password": { "ciphertext": "...", "iv": "...", "salt": "..." },
      "proxyUrl": "https://proxy.example.com",
      "headers": {
        "P-Access-Token-Id": { "ciphertext": "...", "iv": "...", "salt": "..." },
        "P-Access-Token": { "ciphertext": "...", "iv": "...", "salt": "..." }
      }
    }
  ],
  "webcalSubscriptions": [
    {
      "name": "Holidays",
      "url": { "ciphertext": "...", "iv": "...", "salt": "..." },
      "refreshIntervalMinutes": 1440
    }
  ]
}
```

Both `accounts` and `webcalSubscriptions` are optional — omit either array (or leave it empty) if you don't need it.
`proxyUrl` is optional, **plaintext**, unauthenticated, and must be an `http(s)` URL. On the web it is required for any server that does not send CORS headers — a preconfigured account is saved only after the browser successfully probes it, and that probe uses this proxy. Native clients (Android/iOS) ignore it, and the web app drops it for an account that also sets `headers` (a gateway and a proxy cannot be combined; the account is still provisioned, with a warning in the console).

Treat the runtime config as a credential: anyone who can edit it can point `proxyUrl` at a server they control and observe the account credentials while the proxy forwards them after unlock. That is the same exposure webcal `proxyUrl` already has. Unknown keys are tolerated, so one file can serve the web and mobile clients.
The optional `headers` map can be omitted for accounts without a gateway. It works only for direct DAV connections. Configure the gateway to answer CORS preflight `OPTIONS` without requiring the secret headers; see the [gateway setup notes](../README.md#dav-behind-an-authentication-gateway).

### Links into other apps

A description or note can hold a link into another app, such as `obsidian://…`
or `anytype://…`. Calino links web and mail addresses by itself; other apps are
listed in `linkSchemes`, scheme → the name a bare link is shown by:

```json
{
  "version": 1,
  "linkSchemes": { "obsidian": "Obsidian", "tg": "Telegram" }
}
```

A bare `obsidian://open?vault=Notes` then shows as **Obsidian ↗** and opens the
app; a markdown link `[Plan](obsidian://…)` keeps its own text. `javascript`,
`vbscript` and `data` are never linked. Links inside code are left as text.

The field needs no accounts. A config that only lists apps asks for no master
password and does not make the build self-hosted: the onboarding and the
Content Security Policy stay those of a regular build.

**3. Build:**

```bash
docker compose up -d --build
```

### Open an encrypted configuration

1. Open Calino.
2. If the server requires sign-in, enter the download credentials.
3. If Calino asks for the master password, enter it.
4. Check that the expected calendars appear.

With a separate JSON file, Calino remembers the master password in the
browser profile. Clearing browser data removes that password. The download
password is separate. Calino can ask for it again after a reload.

### Lock

To remove the remembered master password, select **Lock Calino** in quick
settings. This also clears the decrypted configuration from memory.
The current CalDAV sessions stay connected. On the next load, Calino asks
for the master password again.

Plaintext configurations have no master password or lock control.

### Brute-Force Protection

The master password prompt limits attempts to 5 before blocking for 1 minute. The browser tracks failed attempts and the cooldown in localStorage.

### Security

| What | Where | Contains |
|------|-------|----------|
| Default runtime config file | Server | Encrypted credentials and URLs, plus readable metadata such as account names and the plain proxy URL |
| Optional plaintext runtime file | Server | Readable credentials, custom header values and private URLs |
| Build-time config | Public JavaScript bundle | The same encrypted config, available to anyone who can load the app |
| localStorage | User's browser | Saved CalDAV credentials and, for the separate JSON flow, the remembered master password |

- Runtime config downloads are private by default in the Docker image. By default, the setup wizard encrypts credentials and feed URLs with AES-256-GCM using a key derived from your password. Use a strong, unique password to protect against offline guessing if someone obtains a copy.
- Calino obfuscates credentials and the remembered master password in browser storage with a key bundled with the app. Anyone who can read the browser storage and app bundle can recover them. The one-password Compose flow keeps the sign-in password out of browser storage.
- The master-password prompt limits attempts in the app. This limit does not apply to offline guessing against a copied file.

### Multiple Accounts

Use **Add Account** for each account before you select **Next**.
One master password protects all accounts and feeds in an encrypted file.
The plaintext option applies to the entire file.

### Docker Compose Example

Use the prebuilt image with a read-only directory mount. Generate the file with
`/setup` and save it as `calino-config/calino.config.json` on the Docker host.

```yaml
services:
  calino:
    image: ghcr.io/ivan-malinovski/calino:main
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      CALINO_CONFIG_PER_USER: ${CALINO_CONFIG_PER_USER:-false}
      CALINO_CONFIG_AUTH_USER: ${CALINO_CONFIG_AUTH_USER:-}
      CALINO_CONFIG_AUTH_HASH: ${CALINO_CONFIG_AUTH_HASH:-}
      CALINO_CONFIG_ALLOW_PUBLIC: ${CALINO_CONFIG_ALLOW_PUBLIC:-false}
      CALINO_ALLOW_PLAINTEXT_CREDENTIALS: ${CALINO_ALLOW_PLAINTEXT_CREDENTIALS:-false}
    volumes:
      - ${CALINO_CONFIG_DIR:-./calino-config}:/calino:ro
```

`CALINO_CONFIG_DIR` is the host directory, including when deploying this snippet
as a Portainer stack. Replace the file in that directory and reload the app to
apply changes. Mounting the directory also supports editors that save by
replacing the file. Caddy serves only `/calino.config.json` from the mount and
sets `Cache-Control: no-store`.

**The mounted file is private by default.** Calino loads normally, and Caddy
returns 404 for the config until you choose how to expose it:

- **Built-in authentication:** Set both `CALINO_CONFIG_AUTH_USER` and
  `CALINO_CONFIG_AUTH_HASH`. Generate the bcrypt hash interactively using
  `docker run --rm -it caddy:2-alpine caddy hash-password`. In a Compose `.env`
  file, put the hash in single quotes to preserve its `$` characters. Use a
  separate password for download access and serve Calino through an HTTPS
  reverse proxy. Calino prompts for the download username and password inside
  the app, fetches the file in the background, and asks for the master password
  if it cannot unlock the config automatically. Public visitors can continue
  without the shared config and reopen sign-in in Settings → Sync. Calino
  does not store the download password, so users may need to sign in again after
  reloading.
- **Authentication at a reverse proxy:** Restrict `/calino.config.json` to
  authorized users at the proxy, make the container reachable only from the
  proxy, and set `CALINO_CONFIG_ALLOW_PUBLIC=true` on the container so the
  proxy can fetch the file. Leave both built-in authentication settings empty.
- **Intentionally public config:** Set `CALINO_CONFIG_ALLOW_PUBLIC=true` with
  both authentication settings empty. Anyone who can reach the app can
  download the file. Use only encrypted config and a strong, unique master
  password.

If you set only one built-in authentication setting, the file stays private
even when `CALINO_CONFIG_ALLOW_PUBLIC=true`. Keep private config out of the
public JavaScript bundle by omitting it from the source directory at build time.

The runtime file takes precedence over bundled config, including app links.
When the file is missing or the server is unreachable, Calino uses bundled
config if available. A malformed runtime file is ignored with a diagnostic in the browser
console. Keep account secrets encrypted with the existing master password.

Calino adds new CalDAV accounts when it loads the credentials. It can update
passwords and headers for accounts it added with this version. Older accounts
can still use saved credentials. Update those accounts in the account settings.
If you remove an entry from the file, the account or subscription stays connected.
For encrypted files, you must unlock the file again after you clear browser storage.

### Dashboard view

Open `/agenda?display=true` on your Calino server. This view works with local
calendars, encrypted configurations and plaintext configurations. It keeps
the usual sign-in and master password checks.

Calino shows events from visible calendars for today and the next six days.
The view includes all-day events, recurring events and events that continue
past midnight. It omits finished events, cancelled events, tasks and journals.
The clock uses the Calino time zone and time format. The date changes at midnight.
Calino checks the clock again when the display wakes.

The display has no navigation, editing controls, keyboard commands or storage
notice. Calino still uses browser storage. Open `/agenda` to return to the
interactive view. The display URL does not change server permissions.
Calino can still send earlier changes from the sync queue.
**Use a separate browser profile and a read-only account on the DAV server.**

Calino checks connected CalDAV accounts every five minutes while the display
is visible. It also checks them when the page becomes visible or the network
connection returns. Feeds keep their configured refresh intervals.

If a DAV server or feed is unavailable at the first connection, the display
shows **Sync failed**. Calino retries temporary connection and server failures
on the next display check. For invalid credentials, correct the configuration.
Then reload the page.

If the display shows **Could not load the hosted configuration**, check the
file, download permissions and response header. Check each account and feed
name. If an encrypted file has invalid entries, Calino can still show events
from valid entries. Reload the page after you correct the problem.
A 404 response means that no runtime file is available.
Calino can still use local calendars. Check the download if expected events
are missing.

#### Add Calino to Glance

**Use only trusted dashboard software.** Pages on the same origin share access
to browser storage. Scripts on that origin can also request the configuration file.

The Docker image sets `X-Frame-Options: SAMEORIGIN`. The dashboard and Calino
must use the same scheme, host and port. A different subdomain or port is a
different origin. The example uses Glance at `https://home.example.org/` and
Calino at `https://home.example.org/cal/`.

1. [Configure the Calino subpath](DOCKER.md#serve-calino-under-a-url-subpath) as `/cal/`.
2. Restrict access to the site at your HTTPS reverse proxy.
3. Open `https://home.example.org/cal/agenda?display=true` in the display browser.
4. If Calino asks for a password, enter it.
5. Check the date and event times.
6. Close the Calino tab. Only one Calino tab or frame can run in the same browser profile and origin.
7. Add this [iframe widget](https://github.com/glanceapp/glance/blob/main/docs/configuration.md#iframe) to the Glance widget list.

   ```yaml
   - type: iframe
     title: Family calendar
     source: "https://home.example.org/cal/agenda?display=true"
     height: 500
   ```

8. Replace the example URL with your display URL.
9. Reload Glance.
10. Check that the calendar shows a known event.
11. If the last event is out of view, increase the widget height.

![Glance with a 500-pixel Calino widget that shows five family events across two days](screenshots/glance-display.png)

Keep credentials out of the widget URL. A server restart alone does not clear
browser storage. First try [encrypted JSON](#separate-json-export) with a
persistent browser profile. Calino remembers the master password after the
first unlock. Built-in download authentication can still require sign-in
after a reload. Docker Quick Start requires sign-in.

### Plaintext credentials for unattended displays

**CAUTION**

Anyone who can read the file can use its passwords, private calendar URLs
and authentication headers. A writable account lets that person change or
delete calendar data. The display URL gives no protection against this risk.

Use this option only if you can restrict access to the display and the file.
Use a dedicated read-only DAV account. Keep the file out of Git, web roots,
build directories and the Vite source tree. Protect the download folder and
all backup copies.

#### Create the file

1. Install a Calino image that supports `CALINO_ALLOW_PLAINTEXT_CREDENTIALS`.
   Older images can send the file without this check.
2. Open `/setup` on a trusted Calino server.
3. Add the display account or subscriptions as in the [JSON procedure](#separate-json-export).
4. Select **Next**.
5. Under **Protection**, select **Advanced · Plaintext credentials**.
6. Read the warning.
7. Check the account and feed names above the confirmation box.
8. If you accept the risk, select **I want to save all credentials without encryption**.
9. Select **Download plaintext JSON**.
10. Move `calino.config.json` to a private directory outside the project.

**Back** clears the confirmation. **Start Over** removes all entries from the wizard.
The wizard checks the file before it permits the download. The file contains
no master password. **Generate Config** and **Download Compose file** still use encryption.

To prepare the file manually, use this format. Replace the example values.
The exact value `"credentialMode": "plaintext"` selects plaintext for the entire file.

```json
{
  "version": 1,
  "credentialMode": "plaintext",
  "accounts": [
    {
      "name": "Family display",
      "url": "https://dav.example.org/",
      "username": "display",
      "password": "replace-with-a-dedicated-read-only-password"
    }
  ]
}
```

Use strings for custom header values and feed URLs. For example, a feed entry
in `webcalSubscriptions` can be
`{"name":"Holidays","url":"https://example.org/holidays.ics"}`.
Do not mix encrypted fields and strings. Do not add `unlockWithSignIn`.

#### Enable the file at runtime

**CAUTION**

With `CALINO_CONFIG_ALLOW_PUBLIC=true` and no built-in authentication, anyone
who can reach the container can download the file. **Do not expose the container
port to the network.** The reverse proxy must control access before you enable downloads.

1. Use the [Compose example](#docker-compose-example) in a private directory.
   For a subpath, use your image with the correct base path.
2. Permit only the reverse proxy to reach the container.
3. At the proxy, permit only the display to download `/calino.config.json`.
   For a subpath installation, include the prefix, for example `/cal/calino.config.json`.
4. Mount the private directory read-only at `/calino`.
5. Check that the file path in the container is `/calino/calino.config.json`.
6. Set `CALINO_ALLOW_PLAINTEXT_CREDENTIALS=true` in the Compose `.env` file.
   The default is `false`. This setting alone does not permit downloads.
7. For unattended access, use the [reverse proxy access option](#docker-compose-example).
   Leave the built-in authentication settings empty.
8. Only behind that restricted proxy, set `CALINO_CONFIG_ALLOW_PUBLIC=true` in the same `.env` file.
9. Run `docker compose up -d --force-recreate` in the Compose directory.
10. From an unauthorized device, check that the proxy refuses the file request.
11. Open the [dashboard view](#dashboard-view) in a fresh display profile.
12. Check that Calino shows a known event without a master password prompt.

If you require built-in shared or per-user sign-in, keep public downloads
disabled. Configure [download authentication](#docker-compose-example) instead
of steps 7 and 8. The user must sign in to download the file.

Caddy checks the credential fields before it sends the file. For an allowed
plaintext file, Caddy sets `X-Calino-Allow-Plaintext-Credentials: true`.
Preserve this response header at the proxy. The browser requires it.
Calino shows a warning in the connection settings and hides the master password lock.

#### Disable plaintext access

1. Set `CALINO_ALLOW_PLAINTEXT_CREDENTIALS=false`.
2. Disable public downloads if you enabled them for the display.
3. Remove the plaintext file from the mounted directory.
4. Recreate the container.
5. Replace any credentials that other people could have obtained.
6. Disconnect the display account in each browser that used the file.
7. Remove private copies of the file when you no longer need them.

These settings stop future downloads. They do not erase saved credentials
or cached events. Before you clear a display profile, save any local data
that you need. To restore encryption, create a new [encrypted JSON file](#separate-json-export).

### Build-time compatibility

The build rejects plaintext credentials in the project-root config. Never
put a runtime config under `public/` or in the Vite development server's
source tree.

If you need a bundled config for static hosting or an existing source build, you
can still place `calino.config.json` in the project root before building. Updating
this config requires a rebuild, and visitors can download its encrypted contents
as part of the JavaScript bundle.

To migrate a Docker install, move the existing encrypted file into the runtime
mount, configure access, and switch to the prebuilt image or rebuild once with
the file removed from the project root. That keeps it out of the new bundle.
The existing master password still works. Older copies of the bundle may still
contain the config, so rotate the underlying credentials if you suspect exposure.

### One instance, separate user configs

Set `CALINO_CONFIG_PER_USER=true` on the container to require sign-in and give
each user a separate config. Use HTTPS and mount the directory read-only, as
above. Lay out the directory as follows:

```text
calino-config/
  auth/users.caddy
  users/alice.json
  users/bob.json
```

Put one `username bcrypt-hash` pair per line in `auth/users.caddy`. Generate a
separate hash for each user with `caddy hash-password`. Use stable, unique
usernames starting with a letter or digit and containing only letters, digits,
underscores, or hyphens, up to 64 characters. Usernames and filenames are case
sensitive. Generate each config with `/setup` and use a separate master password
for each file. Caddy uses the verified username to choose `users/<username>.json`.
This mode ignores the single-user credentials and public-download flag. Keep
the entire directory outside source control and treat the auth file and configs
as private deployment files.

Each user opens the same Calino URL in **their own browser profile**. Calino
requires sign-in before it opens calendars in this mode. On first sign-in it
binds an empty local profile to that identity and rejects another identity in
that profile. Existing Calino users should start in a new profile. Ordinary
tabs in the same browser profile share data. Opening a new page in this mode
requires a connection to the server. Removing a server user blocks future
downloads but cannot delete data already saved in their browser.

Replace a user's JSON file and reload Calino to apply updates. Restart the
container after adding or changing authentication entries so Caddy reads the
updated hashes.

### CORS Requirement

The browser connects directly to your CalDAV server. Your server must allow cross-origin requests. See `docs/CORS_PROXY.md` for details.

### Troubleshooting

| Problem | Solution |
|---------|----------|
| The iframe is blank | Open the display URL in a tab. Check the scheme, host, port and subpath. Close the tab before you reload the dashboard. |
| The display says Calino is open elsewhere | Close other Calino tabs and frames in that browser profile. |
| No events appear after a restart | Check the config download and DAV connection in the regular calendar. Reload the display after both servers start. |
| The master password prompt appears on the display | Check the browser profile. For plaintext, check the file, the container flag and the response header. |
| Prompt doesn't appear | Check the endpoint access settings. If built-in authentication is enabled, open Calino over HTTPS and sign in to the hosted config. For a source build, check the build logs for `[build] Loaded calino.config.json`. |
| "Wrong password" | The master password must match the one used to encrypt. Re-encrypt if needed. |
| "Could not load the hosted configuration" or HTTP 403 | Check the mounted file and proxy permissions. Caddy refuses malformed credential fields and requires [both opt-ins](#plaintext-credentials-for-unattended-displays) for plaintext. A 403 can occur after successful sign-in. |
| Accounts don't connect | Check browser console. Server URL must be reachable and CORS-enabled. |
| Prompt keeps appearing | Don't clear browser localStorage. The master password is stored there. |

---

## Technical Reference (for coding agents)

### Architecture Overview

```
calino.config.json          localStorage              Zustand store
(project root, build-time)  (master password)          (decrypted passwords)
        │                          │                          │
        ▼                          │                          │
    vite.config.ts                  │                          │
    (Vite define at build)          │                          │
        │                          │                          │
        ▼                          │                          │
    JS bundle                       │                          │
    (__CALINO_CONFIG__)             │                          │
        │                          │                          │
        └──────────┬───────────────┘                          │
                   │                                          │
            configLoader.ts                                   │
            (loads runtime or bundled config)                 │
                   │                                          │
                   ▼                                          │
            configStore.ts                                    │
            (unlock → decrypt → store in memory) ─────────────┘
                   │
                   ▼
            useCalDAV.ts
            (adds accounts and updates credentials for managed accounts)
```

### File Map

| File | Role |
|------|------|
| `vite.config.ts` | Reads `calino.config.json` at build time, injects as `__CALINO_CONFIG__` via `define` |
| `src/lib/crypto.ts` | `encryptWithMasterPassword()`, `decryptWithMasterPassword()`, `encryptPassword()`, `decryptPassword()` — PBKDF2 + AES-256-GCM |
| `src/lib/configLoader.ts` | Fetches runtime config on self-hosted web builds, falls back to `__CALINO_CONFIG__`, and validates and caches the selection for the page |
| `src/store/configStore.ts` | Zustand store: master password (encrypted at rest), decrypted CalDAV credentials + webcal URLs, unlock/lock actions |
| `src/features/settings/components/MasterPasswordPrompt.tsx` | Modal UI for master password entry (with brute-force protection) |
| `src/features/caldav/hooks/useCalDAV.ts` | Adds accounts and rotates credentials for accounts it provisioned |
| `src/features/webcal/hooks/useWebcalSubscriptions.ts` | Webcal auto-subscribe logic (mirrors the CalDAV auto-connect effect) |
| `src/features/onboarding/OnboardingModal.tsx` | Waits for config loading and is hidden when accounts or feeds are preconfigured |
| `src/features/setup/SetupPage.tsx` | Browser-based config generator (`/setup` route) — CalDAV accounts and webcal subscriptions |
| `src/features/setup/SetupPage.module.css` | Setup wizard styles |
| `src/App.tsx` | Selects the display route after the access checks |
| `src/features/calendar/components/DisplayAgenda.tsx` | Seven-day agenda, CalDAV refresh and webcal subscriptions |
| `src/hooks/useProvisioning.ts` | Tracks initial connection failures for display retries |
| `e2e/display.spec.ts`, `e2e/setup.spec.ts`, `e2e/runtime-config.spec.ts` | Browser checks for display mode, setup exports and runtime access |
| `scripts/encrypt-password.mjs` | CLI tool to encrypt CalDAV passwords or webcal URLs (alternative to `/setup`) |
| `calino.config.example.json` | Template config file |

### Encryption Details

- **Algorithm:** AES-256-GCM
- **Key derivation:** PBKDF2 with 600,000 iterations, SHA-256
- **Salt:** 16 bytes, random per password
- **IV:** 12 bytes, random per password
- **Encoding:** base64url (URL-safe base64 without padding)

The encryption script (`scripts/encrypt-password.mjs`) and the browser (`src/lib/crypto.ts`) use the same algorithm. The browser's `fromBase64()` function handles base64url-to-standard conversion for `atob()`.

### Auto-Connect Flow

1. `App.tsx` calls `configStore.loadConfigFile()`.
2. The loader selects the runtime or bundled file, validates it and caches the result for this page.
3. For encrypted JSON, the store tries the remembered master password if available. A successful unlock decrypts credentials and sets `isUnlocked`.
4. For explicitly allowed plaintext, the store clears any remembered master password. It installs the validated credentials and sets `isUnlocked` in one update.
5. The CalDAV and webcal hooks start when the configuration is unlocked.
6. For a new account, Calino probes the server and lists calendars before it saves credentials. It then imports events.
7. For an existing managed account, Calino checks for changes to the provisioned credentials.

### Initial connections and retries

`CalDAVProvider` owns the shared DAV connection. The `autoConnectDone` and
`webcalAutoConnectDone` guards prevent repeated setup during a page load.
The hooks process entries in sequence. Concurrent writes to the same credential
list in browser storage can overwrite earlier entries.

`useProvisioning` keeps the indices of entries with temporary failures. It
keeps no copies of passwords or errors. Only the dashboard requests retries.
It skips successful entries and rejected credentials. Normal sync handles
accounts and subscriptions that already exist. A changed configuration file
requires a page reload.

### Onboarding Modal

Preconfigured accounts or feeds suppress the onboarding dialog.
The display route omits onboarding even in a fresh browser profile.

### Config Validation

`configLoader.ts` accepts version 1. Both arrays are optional. A document
without accounts or feeds can still configure links or attendee suggestions.

- In encrypted mode, the account URL, username, password, custom header
  values and feed URLs must contain `ciphertext`, `iv` and `salt`. The loader
  skips invalid entries. The build rejects unencrypted credential fields
  before Vite embeds the config.
- In plaintext mode the loader validates every entry before applying the
  document. It checks DAV and proxy URLs for HTTP(S), allows webcal schemes
  for feed URLs and runs the same custom header checks as encrypted accounts.

### localStorage Keys

| Key | Content |
|-----|---------|
| `calino.masterPassword` | Master password (encrypted with app-level key, `{ iv, data }` JSON) |
| `calino_caldav_credentials` | CalDAV credentials (encrypted with app-level key) |
| `calino_caldav_accounts` | Account metadata (server URL, credential ID, etc.) |

Calino obfuscates the remembered master password, DAV passwords and custom header
values with an app-level key (`APP_SECRET` in `crypto.ts`). Server URLs, usernames
and feed URLs can be readable in local storage.

### Rate Limiting Keys (localStorage)

| Key | Content |
|-----|---------|
| `calino.masterPassword.attempts` | Failed unlock attempt count (shared across tabs, reset on success or after cooldown) |
| `calino.masterPassword.blockedUntil` | Timestamp when the block expires |

### Testing Locally

```bash
# 1. Encrypt password / webcal URL
node scripts/encrypt-password.mjs --master "test123" --url "https://caldav.example.com/dav.php" --username "user" --password "your-password"
node scripts/encrypt-password.mjs --master "test123" --webcal-url "https://example.com/calendar.ics" --name "Holidays"

# 2. Create calino.config.json in project root with the encrypted blob(s)

# 3. Build and run
docker compose up -d --build

# 4. Open http://localhost:8080
# 5. Enter "test123" in the master password prompt
# 6. Accounts should auto-connect and webcal subscriptions should auto-fetch
```

To test without config: delete `calino.config.json` from project root before building. The prompt won't appear.

### Known Limitations

- No support for changing master password without re-encrypting all passwords/URLs
- Build-time config requires a rebuild to update. Runtime config can be updated without rebuilding the image.
- The next load can restore an account that is still in the configuration file.
- Lock does not disconnect active CalDAV sessions in the current tab
- Webcal subscriptions are always read-only in Calino regardless of config, same as manually-added ones

## Attendee suggestions

Add `attendeeSuggestions` to the same `calino.config.json` as any accounts:

```json
{
  "version": 1,
  "attendeeSuggestions": {
    "hidden": ["noreply@calendar.example.com"],
    "domainAliases": [
      { "from": "calendar.example.com", "to": "example.com", "plusDomain": true }
    ]
  }
}
```

Only an exact domain match is rewritten. Here `bob@calendar.example.com`
becomes `bob@example.com`. With `plusDomain`, the first `+` supplies the
new domain: `alice+example.org@calendar.example.com` becomes `alice@example.org`.
Invalid results are dropped. Hidden addresses are checked before and after
rewriting. Rules apply before ranking meeting participants, calendar owners
and contacts, and when excluding your own and already-added addresses. They
never rewrite typed addresses or stored events. Invalid entries log a warning.

These rules require no master password and don't provision accounts. A runtime
file replaces the entire bundle and is not cached; if unavailable only bundled
rules apply. Android uses only the bundle. Docker protects the mounted file by
default: sign in first or explicitly allow public access with
`CALINO_CONFIG_ALLOW_PUBLIC=true`. Re-add this section by hand after using
`/setup`, which does not generate it.
