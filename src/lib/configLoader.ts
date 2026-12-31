import { validateCustomHeaders } from '../features/caldav/client/customHeaders'
import { loadAttendeeRules, type AttendeeRules } from './attendeeRules'
import { Capacitor } from '@capacitor/core'
import { z } from 'zod'
import { loadLinkSchemes } from './appLinks'
import { isMasterEncryptedData, type MasterEncryptedData } from './crypto'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PreconfiguredAccount {
  name: string
  url: MasterEncryptedData
  username: MasterEncryptedData
  password: MasterEncryptedData
  headers?: Record<string, MasterEncryptedData>
  /**
   * Plain (non-secret) CORS proxy base used by browsers. Native builds ignore
   * it. The web app must have it before provisioning, because a preconfigured
   * account is only saved after the server answers a CORS-checked probe.
   */
  proxyUrl?: string
}

export interface PreconfiguredWebcal {
  name: string
  // May embed a secret token in the query string, so encrypted like CalDAV url.
  url: MasterEncryptedData
  refreshIntervalMinutes?: number
  proxyUrl?: string
}

export const QUICK_START_USERNAME = 'calino'

// The default JSON export and Docker Quick Start require encrypted credentials.
export interface CalinoConfig {
  credentialMode?: never
  unlockWithSignIn?: true
  version: number
  accounts: PreconfiguredAccount[]
  webcalSubscriptions: PreconfiguredWebcal[]
}

// ─── Global constant injected at build time ──────────────────────────────────

declare const __CALINO_CONFIG__: Record<string, unknown> | null

// ─── Config loading ──────────────────────────────────────────────────────────

export interface LoadedConfig {
  config: CalinoConfig | z.infer<typeof PlaintextConfigSchema> | null
  attendeeSuggestions?: AttendeeRules
  linkSchemes: Record<string, string>
  runtimeConfigFailed?: true
  requiresSignIn?: true
  perUser?: true
  quickStart?: true
  verifiedUser?: string
}

let configLoad: Promise<LoadedConfig> | undefined

const MasterEncryptedDataSchema = z.custom<MasterEncryptedData>(
  (value) => isMasterEncryptedData(value),
  { message: 'Expected MasterEncryptedData shape' }
)

const ProxyUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'Expected an http(s) proxy URL',
  })

const PreconfiguredAccountSchema = z.object({
  name: z.string().trim().min(1),
  url: MasterEncryptedDataSchema,
  username: MasterEncryptedDataSchema,
  password: MasterEncryptedDataSchema,
  headers: z.record(z.string(), MasterEncryptedDataSchema).optional(),
  proxyUrl: ProxyUrlSchema.optional(),
})

const PreconfiguredWebcalSchema = z.object({
  name: z.string().trim().min(1),
  url: MasterEncryptedDataSchema,
  refreshIntervalMinutes: z.number().positive().optional(),
  proxyUrl: z.string().trim().min(1).optional(),
})

const CalinoConfigEnvelopeSchema = z.object({
  attendeeSuggestions: z.unknown().optional(),
  credentialMode: z.literal('plaintext').optional(),
  version: z.literal(1),
  unlockWithSignIn: z.literal(true).optional(),
  accounts: z.array(z.unknown()).default([]),
  webcalSubscriptions: z.array(z.unknown()).optional(),
})

// Validate the whole plaintext document before provisioning anything. A
// mixed config must never turn encrypted fields into empty strings.
const httpUrl = z.url({ protocol: /^https?$/ })
export const PlaintextConfigSchema = z.object({
  version: z.literal(1),
  credentialMode: z.literal('plaintext'),
  unlockWithSignIn: z.never().optional(),
  accounts: z
    .array(
      PreconfiguredAccountSchema.extend({
        url: httpUrl,
        username: z.string().min(1),
        password: z.string().min(1),
        headers: z
          .record(z.string(), z.string())
          .transform((headers, ctx) => {
            try {
              return validateCustomHeaders(headers)
            } catch {
              ctx.addIssue({ code: 'custom', message: 'Invalid account headers' })
              return z.NEVER
            }
          })
          .optional(),
        proxyUrl: httpUrl.optional(),
      })
    )
    .default([]),
  webcalSubscriptions: z
    .array(
      PreconfiguredWebcalSchema.extend({
        url: z.url({ protocol: /^(https?|webcals?)$/ }),
        proxyUrl: httpUrl.optional(),
      })
    )
    .default([]),
})

function fetchRuntimeConfig(authorization?: string): Promise<Response> {
  return fetch(`${import.meta.env.BASE_URL}calino.config.json`, {
    cache: 'no-store',
    headers: {
      'X-Calino-Config-Fetch': '1',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
}

async function selectConfig(): Promise<LoadedConfig | null> {
  const bundled = typeof __CALINO_CONFIG__ === 'undefined' ? null : __CALINO_CONFIG__
  if (!__CALINO_RUNTIME_CONFIG__ || Capacitor.isNativePlatform()) return parseConfig(bundled)

  // An absent runtime file is normal. A rejected one must not look like a
  // successful load of an empty calendar on an unattended display.
  const failed: LoadedConfig = { config: null, linkSchemes: {}, runtimeConfigFailed: true }
  try {
    const response = await fetchRuntimeConfig()
    const mode = response.headers.get('X-Calino-Config-Mode')
    if (mode === 'quick-start')
      return { config: null, linkSchemes: {}, requiresSignIn: true, quickStart: true }
    if (mode === 'per-user') {
      return { config: null, linkSchemes: {}, requiresSignIn: true, perUser: true }
    }
    if (response.status === 401 && response.headers.get('X-Calino-Config-Auth') === 'basic') {
      return { config: null, linkSchemes: {}, requiresSignIn: true }
    }
    // A proxy can replace Caddy's refusal with an HTML error page. Check the
    // status before treating HTML as the SPA fallback for a missing config.
    if (response.status === 403) return failed
    if (response.status === 404) return parseConfig(bundled)
    if (!response.ok) {
      console.warn('[configLoader] Runtime config request failed:', response.status)
      return { ...failed, ...parseConfig(bundled) }
    }
    if (response.headers.get('content-type')?.includes('text/html')) {
      return parseConfig(bundled)
    }
    try {
      return parseConfig(await response.json(), response) ?? failed
    } catch {
      console.warn('[configLoader] Runtime config is not valid JSON')
      return failed
    }
  } catch {
    console.warn('[configLoader] Runtime config is unavailable; using bundled config')
    return { ...failed, ...parseConfig(bundled) }
  }
}

export function loadConfigDocument(): Promise<LoadedConfig> {
  return (configLoad ??= selectConfig().then(
    (document) => document ?? { config: null, linkSchemes: {} }
  ))
}

export async function loadConfig(): Promise<LoadedConfig['config']> {
  return (await loadConfigDocument()).config
}

export async function signInToRuntimeConfig(
  username: string,
  password: string
): Promise<LoadedConfig | 'unauthorized' | 'unavailable' | 'insecure'> {
  if (!window.isSecureContext) return 'insecure'
  if (username.includes(':')) return 'unauthorized'

  try {
    const bytes = new TextEncoder().encode(`${username}:${password}`)
    const encoded = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    const response = await fetchRuntimeConfig(`Basic ${encoded}`)
    // Caddy returns 403 for a rejected document even after successful sign-in.
    if (response.status === 401) return 'unauthorized'
    if (!response.ok) return 'unavailable'
    const document = parseConfig(await response.json(), response)
    if (!document) return 'unavailable'
    const mode = response.headers.get('X-Calino-Config-Mode')
    if (mode === 'quick-start') return { ...document, quickStart: true }
    if (mode !== 'per-user') return document

    const verifiedUser = response.headers.get('X-Calino-Config-User')
    if (!verifiedUser || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(verifiedUser))
      return 'unavailable'
    return { ...document, perUser: true, verifiedUser }
  } catch {
    return 'unavailable'
  }
}

function parseConfig(raw: unknown, response?: Response): LoadedConfig | null {
  if (raw === null) return null

  const envelope = CalinoConfigEnvelopeSchema.safeParse(raw)
  if (!envelope.success) {
    console.warn('[configLoader] Invalid config, ignoring', envelope.error.issues)
    return null
  }

  if (envelope.data.credentialMode === 'plaintext') {
    if (
      response?.headers.get('X-Calino-Allow-Plaintext-Credentials') !== 'true' ||
      response.headers.get('X-Calino-Config-Mode') === 'quick-start'
    ) {
      console.warn('[configLoader] Plaintext requires an explicitly enabled runtime deployment')
      return null
    }
    const result = PlaintextConfigSchema.safeParse(raw)
    if (
      !result.success ||
      !(result.data.accounts.length || result.data.webcalSubscriptions.length)
    ) {
      console.warn('[configLoader] Invalid plaintext configuration, ignoring')
      return null
    }
    console.warn(
      '[configLoader] Plaintext credentials are visible to anyone with access to the config'
    )
    return {
      config: result.data,
      linkSchemes: loadLinkSchemes(raw),
      attendeeSuggestions: loadAttendeeRules(envelope.data.attendeeSuggestions),
    }
  }

  // Keep valid encrypted entries, but let a display report missing calendars.
  let skippedEntry = false
  const accounts: PreconfiguredAccount[] = []
  for (const raw of envelope.data.accounts) {
    const parsed = PreconfiguredAccountSchema.safeParse(raw)
    if (parsed.success) {
      accounts.push(parsed.data)
    } else {
      skippedEntry = true
      console.warn('[configLoader] Skipping invalid account entry', parsed.error.issues)
    }
  }

  const webcalSubscriptions: PreconfiguredWebcal[] = []
  for (const raw of envelope.data.webcalSubscriptions ?? []) {
    const parsed = PreconfiguredWebcalSchema.safeParse(raw)
    if (parsed.success) {
      webcalSubscriptions.push(parsed.data)
    } else {
      skippedEntry = true
      console.warn('[configLoader] Skipping invalid webcal subscription entry', parsed.error.issues)
    }
  }

  return {
    ...(response && skippedEntry ? { runtimeConfigFailed: true } : {}),
    config:
      accounts.length || webcalSubscriptions.length
        ? {
            version: 1,
            accounts,
            webcalSubscriptions,
            ...(envelope.data.unlockWithSignIn ? { unlockWithSignIn: true } : {}),
          }
        : null,
    linkSchemes: loadLinkSchemes(raw),
    attendeeSuggestions: loadAttendeeRules(envelope.data.attendeeSuggestions),
  }
}

/**
 * Reset cached config (for testing).
 */
export function resetConfigCache(): void {
  configLoad = undefined
}
