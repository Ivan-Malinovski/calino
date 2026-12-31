import { readFileSync, existsSync } from 'node:fs'
import { defineConfig, loadEnv, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { configDefaults } from 'vitest/config'
import { caldavMockPlugin } from './e2e/fixtures/vite-caldav-mock'
import { carddavMockPlugin } from './e2e/fixtures/vite-carddav-mock'
import { assertBundledConfig } from './src/config/bundledConfig.ts'
import { normalizeBasePath } from './src/config/basePath.ts'
import { contentSecurityPolicy } from './src/config/contentSecurityPolicy.ts'
import { fontScalePostcss } from './src/config/fontScale.ts'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

// Load self-hosted config at build time (baked into bundle, not served as separate file)
if (existsSync(new URL('./public/calino.config.json', import.meta.url))) {
  throw new Error('Move calino.config.json out of public/. Vite copies public files verbatim.')
}
const configPath = new URL('./calino.config.json', import.meta.url)
let calinoConfig: Record<string, unknown> | null = null
if (process.env.CALINO_E2E_MOCK !== '1' && existsSync(configPath)) {
  try {
    calinoConfig = JSON.parse(readFileSync(configPath, 'utf-8'))
  } catch {
    // JSON parser diagnostics may include a fragment of the source file.
    throw new Error('Unable to read calino.config.json as JSON')
  }
  assertBundledConfig(calinoConfig)
  const accountCount = Array.isArray(calinoConfig?.accounts) ? calinoConfig.accounts.length : 0
  console.log('[build] Loaded calino.config.json —', accountCount, 'account(s)')
}

// A config counts as self-hosted when it preconfigures accounts or webcal
// subscriptions, as in loadConfig; one that only lists linkSchemes does not.
const entryCount = (key: string): number => {
  const entries = calinoConfig?.[key]
  return Array.isArray(entries) ? entries.length : 0
}
const isSelfHosted =
  entryCount('accounts') + entryCount('webcalSubscriptions') > 0 ||
  process.env.CALINO_SELF_HOSTED === 'true'

// Never bake local account configuration into an E2E bundle.
if (process.env.CALINO_E2E_MOCK === '1') {
  calinoConfig = {
    version: 1,
    linkSchemes: { obsidian: 'Obsidian' },
  }
}

// The cross-origin diagnostics fixture is deliberately plain HTTP. Permit that
// transport without changing hosted-only UI behavior across the rest of E2E.
const allowHttpConnections = isSelfHosted || process.env.CALINO_E2E_MOCK === '1'

// Unset (the default) keeps the dev server localhost-only; see the SECURITY
// note on `server.host` below before setting it.
const devHost = process.env.CALINO_DEV_HOST

// What the browser dials for HMR; see the note on `server.hmr` below. On
// localhost the socket is pinned to its own port, so it is cross-origin to the
// page and 'self' does not cover it. Chromium lets the CSP's `http:` source
// match `ws:`, but Firefox does not, and it raises the blocked socket as an
// uncaught NS_ERROR_CONTENT_BLOCKED. The dev-served page names it explicitly.
// Builds never load the HMR client, so this stays out of production CSPs.
const hmr = devHost ? true : { host: 'localhost', port: 8080 }
const devConnectSources = typeof hmr === 'object' ? [`ws://${hmr.host}:${hmr.port}`] : []

// The Tauri CLI sets TAURI_ENV_* while it runs the desktop build (desktop/).
// The desktop shell's IPC channel is `ipc:` on Linux and http://ipc.localhost
// on Windows; without them in connect-src it falls back to a slower path.
const desktopConnectSources = process.env.TAURI_ENV_PLATFORM ? ['ipc:', 'http://ipc.localhost'] : []

const appConfig = {
  // The app reads these non-VITE_ build-time values from import.meta.env.
  // Keep the allowlist narrow: CALINO_DEV_* and other server-only settings
  // must not be exposed to browser code.
  envPrefix: ['VITE_', 'CALINO_GITHUB_REPO', 'CALINO_CONTACT_EMAIL', 'CALINO_ENABLE_SW'],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __CALINO_CONFIG__: JSON.stringify(calinoConfig),
    __CALINO_SELF_HOSTED__: JSON.stringify(isSelfHosted),
    __CALINO_RUNTIME_CONFIG__: JSON.stringify(isSelfHosted || process.env.CALINO_E2E_MOCK === '1'),
  },
  plugins: [
    {
      name: 'calino-deployment-version',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'calino-version.json',
          source: JSON.stringify({ version: pkg.version }),
        })
      },
      configureServer(server) {
        server.middlewares.use('/calino-version.json', (_req, res) => {
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ version: pkg.version }))
        })
      },
    },
    {
      name: 'calino-content-security-policy',
      enforce: 'pre',
      transformIndexHtml: (html, ctx) =>
        html.replace(
          '__CALINO_CONTENT_SECURITY_POLICY__',
          contentSecurityPolicy(allowHttpConnections, [
            ...(ctx.server ? devConnectSources : []),
            ...desktopConnectSources,
          ])
        ),
    },
    react(),
    nodePolyfills(),
    caldavMockPlugin(),
    carddavMockPlugin(),
  ],
  server: {
    // SECURITY: default to localhost-only. The dev server has known
    // WebSocket arbitrary file read CVEs (CVE-2026-39363, see
    // GHSA-p9ff-h696-f583) — binding to 0.0.0.0 means anyone on the
    // local network can read source files via the dev WebSocket. Set
    // CALINO_DEV_HOST=0.0.0.0 only when you actually need LAN access
    // (e.g. testing on a phone).
    host: devHost ?? 'localhost',
    // Guards against DNS rebinding, so this is a hostname allowlist — bare IPs
    // are permitted by Vite already. Add whatever name you reach the dev box by
    // (plus CALINO_DEV_ALLOWED_HOSTS for one-offs that don't belong in git).
    allowedHosts: [
      'jankyboi',
      'desktop',
      'desktop.camel-vibe.ts.net',
      'localhost',
      ...(process.env.CALINO_DEV_ALLOWED_HOSTS?.split(',').map((h) => h.trim()) ?? []),
    ].filter(Boolean),
    // `hmr.host`/`hmr.port` describe what the *browser* dials, not what we
    // bind. Pinning the host to the bind address breaks every other route (a
    // 0.0.0.0 bind told clients to open ws://0.0.0.0:8080); pinning a separate
    // port breaks reverse proxies like `tailscale serve`, which only forwards
    // the main one. Off localhost, share the server's port and let the client
    // infer the origin from window.location — that also keeps the socket
    // same-origin, so strict extension CSPs allow it under 'self'.
    hmr,
  },
  css: {
    // Makes every font size follow the Font Size setting; see fontScale.ts.
    postcss: { plugins: [fontScalePostcss()] },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      // Second entry for the Android background sync worker, which loads
      // headless.html in an offscreen WebView at the same origin as the app so
      // it can read the stored accounts. It shares the app's modules, so this
      // costs a small extra chunk, not a second copy. See src/headless.ts.
      input: {
        main: path.resolve(__dirname, 'index.html'),
        mini: path.resolve(__dirname, 'mini.html'),
        headless: path.resolve(__dirname, 'headless.html'),
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // Pin the zone so date handling is asserted against a fixed offset rather
    // than whatever the machine happens to be. Several suites (NLParser,
    // DayEventsPopup, recurrence) were written against a UTC+ zone and only
    // passed by accident of the author's machine; pinning makes that
    // assumption explicit and true on a UTC CI box.
    //
    // The suite runs twice, once either side of UTC, because a single pin can
    // only face one way and both directions have produced real bugs: west is
    // where the `toISOString()` habit breaks (#116, the recurrence UNTIL
    // description), east is where reading a floating date with UTC getters
    // breaks (the all-day UNTIL serializer). A test file cannot pick its own
    // zone — reassigning `process.env.TZ` inside a worker is a no-op, since the
    // zone is resolved before the test runs — so this has to be two projects
    // rather than a helper. Anything genuinely zone-dependent must derive its
    // expectation from the ambient zone, not hardcode one offset.
    projects: [
      { extends: true, test: { name: 'west', env: { TZ: 'America/New_York' } } },
      {
        extends: true,
        test: {
          name: 'east',
          env: { TZ: 'Europe/Copenhagen' },
          // The perf spec asserts wall-clock budgets, so it measures whatever
          // else the machine is doing — and the two projects run concurrently.
          // It has no zone dependence, so one run is the whole of its value.
          // Password derivation is CPU-heavy and independent of local dates.
          // Keep the full crypto tests (including the worker fallback) in west.
          exclude: [
            ...configDefaults.exclude,
            'e2e/**',
            '.claude/**',
            '**/*.perf.test.ts',
            'src/lib/__tests__/crypto.test.ts',
            'src/lib/__tests__/cryptoWorker.test.ts',
          ],
        },
      },
    ],
    // e2e/ is for Playwright tests, not vitest — keep them out of `pnpm test`.
    // .claude/ may contain nested git worktrees with their own copy of this
    // repo; without excluding it, vitest resolves duplicate React/component
    // modules from those worktrees and tests fail with "Invalid hook call".
    exclude: [...configDefaults.exclude, 'e2e/**', '.claude/**'],
    // CSS imports are stubbed to empty by default, which also swallows `?raw`.
    // The contrast tests parse built-in.css as text to re-derive its ratios, so
    // that one file has to come through intact. Scoped deliberately: enabling
    // CSS wholesale would make CSS-module imports return real class names
    // instead of the proxy other tests rely on.
    css: { include: [/built-in\.css/] },
  },
} satisfies UserConfig

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CALINO_BASE_PATH')
  return {
    ...appConfig,
    base: normalizeBasePath(process.env.CALINO_BASE_PATH ?? env.CALINO_BASE_PATH),
  }
})
