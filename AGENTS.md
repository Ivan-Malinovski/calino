# Calino agent guide

This repository contains a React 19 + TypeScript + Vite calendar client for
CalDAV, with CardDAV contacts, webcal subscriptions, natural-language event
entry, and an Android wrapper built with Capacitor. The web app and Android app
share the implementation in `src/`; Android-specific code lives under
`android/` and is documented in [`android/CLAUDE.md`](android/CLAUDE.md).

## Project facts

- The project is pre-1.0 and follows semver. The version in `package.json` is
  the single source of truth for web and Android builds.
- Zustand stores persist most settings and accounts in browser `localStorage`.
  The event and contact caches (`calino-storage`, `calino-contacts`), raw
  iCalendar documents, attachments, and contact photos use IndexedDB. The two
  caches load asynchronously. Before `main.tsx` imports `foreground.tsx`, it
  acquires the writer lock or establishes a read-only session with a compatible
  writer. Keep store imports out of the startup lock and waiting screen.
  Only the writer can migrate, save, sync, replay offline changes, or send
  reminders. Use `deferEdit` or `requestEditing` before an edit. Check the
  current record after handover. See `src/lib/tabSession.ts`, `src/lib/tabStores.ts`
  and `e2e/tab-handover.spec.ts`.
- CalDAV and CardDAV traffic goes directly from the browser to the configured
  server unless an account proxy is configured. Webcal feeds and optional AI
  photo extraction are additional user-configured network integrations.
- `desktop/` holds a Tauri v2 shell that packages the same web build as a
  Windows/Linux desktop app; see [`desktop/README.md`](desktop/README.md). It
  injects scripts from `desktop/shim/` and relies on cross-origin requests
  going through the global `fetch`.
- `vite.config.ts` builds both the main app (`index.html`) and the Android
  background-sync entry (`headless.html`). Do not assume the build has only one
  HTML entry.
- Do not commit credentials, `calino.config.json`, keystores, or local
  environment files. The repository's `.gitignore` lists the local files that
  contain secrets or generated state.
- The Android release signing key is backed up in the Bitwarden vault item `Calino (Capacitor) release signing key`. If `android/keystore*` is missing, restore it as described in `android/CLAUDE.md` ("Release key backup") before building a release, and never generate a replacement key.

## Commands

Use pnpm 10 from the repository root. The authoritative command list is in
`package.json`; these are the common checks:

```bash
pnpm install
pnpm dev
pnpm typecheck
pnpm lint
pnpm test:run
pnpm test:e2e
pnpm check
pnpm build
```

## Testing policy

Every user-visible behavior change needs a passing Playwright spec. Pure type
changes, internal refactors with no visible effect, and semantic-neutral CSS
changes are exempt. E2E-specific fixtures, selectors, environment details, and
gotchas are documented in [`e2e/AGENTS.md`](e2e/AGENTS.md).

## Fast iteration

Run only the smallest relevant tests during iteration; reserve broad checks
for the final pass. `pnpm test:focus` takes explicit unit and/or Playwright
files, rejects an empty selection and runs only west and Chromium (no retries).
Use `--zones` for time-sensitive work, `-g pattern` for one case. Example:

```bash
pnpm test:focus src/lib/__tests__/cacheStorage.test.ts e2e/event-cache-storage.spec.ts
```

`pnpm test:changed --list` previews Vitest import dependents and edited browser
specs against HEAD (including uncommitted changes). Drop `--list` to run; more
than 12 unit files or 3 specs requires explicit `test:focus` selection. Add
relevant browser specs explicitly for application changes. Dynamic imports,
fixtures, deleted modules and config changes can escape dependency selection.

Pure logic tests can start with `// @vitest-environment node` to skip jsdom
and the browser setup. Leave this off tests relying on browser APIs, i18n or
shared mocks. Full checks still cover both time zones and normal browser CI.

The full release browser runner prebuilds once, then runs source-dependent
specs separately (see `e2e/AGENTS.md`). Do not use the release runner for a
focused change. Node 24+ is required for the Capacitor 9 CLI.

## Verification

For user-visible changes, run the smallest focused check and the broader checks
appropriate to the risk. `pnpm check` covers typecheck, lint, unit tests, and
the production build; it does not run E2E tests.

## Release and deployment

`scripts/release.sh` is mutating: it can run checks, bump versions, commit,
push, tag, and create a release. Read its `--help` output and
`docs/RELEASE_CHECKLIST.md` before using it. Docker and Android release details
are in `docs/DOCKER.md` and `android/CLAUDE.md`.

PR regression CI runs a small, fixed selection of west Vitest files and
Chromium startup, editing, navigation and sync-queue tests. It does not
replace targeted tests for the changed feature or full release checks.
