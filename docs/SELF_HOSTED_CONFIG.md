# Self-Hosted CalDAV & Webcal Configuration

## User Guide

### What is this?

If you self-host Calino, you can preconfigure CalDAV accounts and webcal (`.ics` URL) subscriptions so users don't need to manually enter server URLs, usernames, and passwords. Instead, you encrypt the sensitive values with a master password, and users just enter that master password once to unlock everything — both CalDAV accounts and webcal subscriptions live in the same `calino.config.json` and unlock together.

**For new Docker installs, use runtime config.** Use the [Compose export](#single-user-docker-quick-start) for one user, or [mount the JSON config](#docker-compose-example) for a shared or per-user deployment. Both keep the encrypted config out of the public JavaScript bundle and allow updates without rebuilding the image. [Build-time config](#build-time-compatibility) remains supported for existing installations and static hosting.

### Single-user Docker quick start

1. Open `/setup`, add your accounts or feeds, and choose a strong, unique password.
2. Select **Download Compose file**. Save `compose.yaml` in its own folder and run `docker compose up -d` there.
3. Open `http://localhost:8080` on the Docker host and sign in with the password you chose. Calino also uses it to unlock the encrypted config.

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

The easiest way to generate a config file is the browser-based setup wizard. No Node.js required.

**1. Open `/setup` in any Calino instance:**

```
http://localhost:8080/setup    # Local Docker
https://calino.io/setup        # Hosted instance
```

The wizard generates the file in your browser. If you test a connection, Calino sends the credentials to the CalDAV server you entered.

**2. Add your CalDAV accounts and/or webcal subscriptions:**

Enter the server URL, username, and password for each CalDAV account (test the connection before adding), and/or a name + `.ics`/`webcal://` URL for each calendar subscription. For a DAV server behind an authentication gateway, add its custom HTTP headers here; each value is encrypted in the generated config. Use the `/setup` generator for headers because the CLI encryption script does not generate them. Either collection may be empty, but the generated config keeps both `accounts` and `webcalSubscriptions` arrays so it passes the build-time schema.

**3. Set a master password:**

This password encrypts your CalDAV credentials. Share it with users who should have access.

**4. Download the config:**

Click "Generate Config" — the encrypted `calino.config.json` downloads automatically.

**5. Deploy the config:**

With the prebuilt image, [mount the config directory and configure access](#docker-compose-example).
Start the container and reload Calino. If you build from source, you can also
copy the file into the project root and run `docker compose up -d --build`.

**6. Tell users the master password.**

When they open Calino, they'll sign in if the server requires it. After they enter the master password, Calino connects the preconfigured accounts.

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

### User Experience

1. Open Calino → master password prompt appears (blurred background)
2. Enter master password → CalDAV accounts connect and webcal subscriptions fetch, calendars load
3. Done. The master password is remembered in the browser (encrypted in localStorage).
4. On refresh → no prompt, accounts and subscriptions are still connected.
5. Clear browser data → prompt appears again.
6. Lock icon in settings dropdown → clears master password, prompt appears on next load.

### Lock

When preconfigured accounts are active, a lock icon appears in the settings dropdown (next to "All settings"). Clicking it:

- Removes the encrypted master password from localStorage
- Clears decrypted credentials from memory
- Shows the master password prompt on next page load

The lock does **not** disconnect active CalDAV sessions in the current tab — it prevents future access until the master password is re-entered.

### Brute-Force Protection

The master password prompt limits attempts to 5 before blocking for 1 minute. The browser tracks failed attempts and the cooldown in localStorage.

### Security

| What | Where | Contains |
|------|-------|----------|
| Runtime config file | Server | Encrypted credentials and URLs, plus readable metadata such as account names and the plain proxy URL |
| Build-time config | Public JavaScript bundle | The same encrypted config, available to anyone who can load the app |
| localStorage | User's browser | Saved CalDAV credentials and, for the separate JSON flow, the remembered master password |

- Runtime config downloads are private by default in the Docker image. The config encrypts credentials and feed URLs with AES-256-GCM using a key derived from your password. Use a strong, unique password to protect against offline guessing if someone obtains a copy.
- Calino obfuscates credentials and the remembered master password in browser storage with a key bundled with the app. Anyone who can read the browser storage and app bundle can recover them. The one-password Compose flow keeps the sign-in password out of browser storage.
- The master-password prompt limits attempts in the app. This limit does not apply to offline guessing against a copied file.

### Multiple Accounts

You can add as many accounts as needed. Each has its own encrypted password:

```json
{
  "version": 1,
  "accounts": [
    { "name": "Personal", "url": "...", "username": "user1", "password": { ... } },
    { "name": "Work", "url": "...", "username": "user2", "password": { ... } }
  ]
}
```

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
When the file is missing or the request fails, Calino uses bundled config if
available. A malformed runtime file is ignored with a diagnostic in the browser
console. Keep account secrets encrypted with the existing master password.

After unlock, new CalDAV accounts are added and Calino can rotate passwords and
headers for accounts it provisioned with this version. Existing accounts that
predate provisioning tracking still use their saved credentials. Edit those
through account settings. Removing an entry from the mounted file leaves the
existing account or subscription connected. Clearing browser storage still
requires entering the master password again.

#### Build-time compatibility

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
| Prompt doesn't appear | Check the endpoint access settings. If built-in authentication is enabled, open Calino over HTTPS and sign in to the hosted config. For a source build, check the build logs for `[build] Loaded calino.config.json`. |
| "Wrong password" | The master password must match the one used to encrypt. Re-encrypt if needed. |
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

1. `App.tsx` mounts → calls `configStore.loadConfigFile()`
2. `loadConfigFile()` reads the runtime or bundled config, validates it, and caches it for the page
3. If config exists and master password is in localStorage → calls `unlock(storedPassword)`
4. `unlock()` decrypts all account passwords → sets `isUnlocked = true`
5. `useCalDAV` effect watches `isUnlocked` → triggers auto-connect
6. Auto-connect iterates config accounts sequentially (not concurrently!)
7. For each account: calls `addAccount()` which discovers server, tests connection, saves credentials, fetches calendars and events

### Critical: Sequential Auto-Connect

The auto-connect loop **must** run sequentially (`await` in a `for` loop), not concurrently. The reason:

`saveCredentials()` in `src/features/caldav/client/credentials.ts` does a read-modify-write on localStorage:
```typescript
const stored = getAllStoredCredentials()  // read
stored.push(newCredential)                // modify
localStorage.setItem(...)                 // write
```

If two `addAccount()` calls run concurrently, they read the same state, both push, and the last write clobbers the first credential. This causes "Credentials not found" errors when enabling settings sync.

### Module-Level Guard

`autoConnectDone` is a **module-level** variable (not a `useRef`), because `useCalDAV()` is called in 14+ components. Each hook instance would have its own ref, causing auto-connect to run 14 times. The module-level variable is shared across all instances.

### Onboarding Modal

`OnboardingModal.tsx` checks `hasPreconfiguredAccounts` from `configStore`. If true, it returns `null` — the onboarding wizard is hidden since the user doesn't need to manually add a CalDAV account.

### Config Validation

`configLoader.ts` validates the config strictly:
- `version` must be `1`
- `accounts` must be an array (it may be empty when webcal subscriptions are configured)
- Each account needs `name`, `url`, `username` (non-empty strings)
- `password` must have `ciphertext`, `iv`, `salt` (strings) — checked via `isMasterEncryptedData()`
- Invalid accounts are skipped with a warning, not fatal
- Returns `null` if no config was injected, the envelope is invalid, or both collections are empty

### localStorage Keys

| Key | Content |
|-----|---------|
| `calino.masterPassword` | Master password (encrypted with app-level key, `{ iv, data }` JSON) |
| `calino_caldav_credentials` | CalDAV credentials (encrypted with app-level key) |
| `calino_caldav_accounts` | Account metadata (server URL, credential ID, etc.) |

Both the master password and CalDAV credentials are encrypted with the same app-level key (`APP_SECRET` in `crypto.ts`). Plaintext never touches localStorage.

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
- Preconfigured accounts and webcal subscriptions are read-only in the settings UI (can't delete or edit them)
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
