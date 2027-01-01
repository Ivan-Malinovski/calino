import { stopDesktopPush } from '@/features/desktop/push/control'
import { isWriter } from '@/lib/tabSession'
import { create } from 'zustand'
import { bindHostedProfile, getHostedProfile } from '../lib/hostedProfile'
import { validateCustomHeaders } from '../features/caldav/client/customHeaders'
import { loadConfigDocument, signInToRuntimeConfig, type LoadedConfig } from '../lib/configLoader'
import {
  decryptWithMasterPassword,
  encryptPassword,
  decryptPassword,
  isEncryptedPassword,
} from '../lib/crypto'

// ─── Types ───────────────────────────────────────────────────────────────────

interface DecryptedCredential {
  url: string
  username: string
  password: string
  customHeaders?: Record<string, string>
  proxyUrl?: string
}

interface DecryptedWebcalSubscription {
  name: string
  url: string
  refreshIntervalMinutes?: number
  proxyUrl?: string
}

interface ConfigState {
  // Config file data
  config: LoadedConfig['config']
  configLoaded: boolean
  runtimeConfigFailed: boolean
  checkingMasterPassword: boolean
  perUser: boolean
  quickStart: boolean
  runtimeSignIn: 'required' | 'dismissed' | null
  attendeeSuggestions?: LoadedConfig['attendeeSuggestions']
  linkSchemes: Record<string, string> | null

  // Master password
  masterPassword: string | null

  // Decrypted credentials (memory only — never persisted)
  decryptedCredentials: DecryptedCredential[]
  decryptedWebcalSubscriptions: DecryptedWebcalSubscription[]

  // Derived state
  isUnlocked: boolean
  hasPreconfiguredAccounts: boolean
  hasPreconfiguredWebcal: boolean

  // Actions
  loadConfigFile: () => Promise<void>
  signIn: (
    username: string,
    password: string
  ) => Promise<'ok' | 'unauthorized' | 'unavailable' | 'insecure' | 'otherProfile'>
  setRuntimeSignInOpen: (open: boolean) => void
  unlock: (masterPassword: string) => Promise<boolean>
  lock: () => Promise<void>
  getCredential: (accountUrl: string, username: string) => DecryptedCredential | null
  getDecryptedCredentials: () => DecryptedCredential[]
}

// ─── localStorage helpers (encrypted at rest) ───────────────────────────────

const MASTER_PASSWORD_KEY = 'calino.masterPassword'

async function getStoredMasterPassword(): Promise<string | null> {
  try {
    const raw = localStorage.getItem(MASTER_PASSWORD_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (isEncryptedPassword(parsed)) {
      return await decryptPassword(parsed)
    }
    return null
  } catch {
    return null
  }
}

async function setStoredMasterPassword(password: string | null): Promise<void> {
  if (!isWriter()) return
  try {
    if (password) {
      // SECURITY NOTE: encryptPassword uses the app-level fixed-key
      // obfuscation (see src/lib/crypto.ts header). This is NOT real
      // encryption of the master password — anyone with the JS bundle
      // can decrypt it. The proper fix is to never persist the master
      // password and require the user to unlock each session; tracked
      // for v1.1.
      const encrypted = await encryptPassword(password)
      localStorage.setItem(MASTER_PASSWORD_KEY, JSON.stringify(encrypted))
    } else {
      localStorage.removeItem(MASTER_PASSWORD_KEY)
    }
  } catch {
    // localStorage unavailable
  }
}

// ─── Store ───────────────────────────────────────────────────────────────────

export const useConfigStore = create<ConfigState>((set, get) => ({
  // Initial state
  config: null,
  configLoaded: false,
  runtimeConfigFailed: false,
  checkingMasterPassword: false,
  perUser: getHostedProfile() !== null,
  quickStart: false,
  runtimeSignIn: null,
  linkSchemes: null,
  masterPassword: null, // loaded async in loadConfigFile
  decryptedCredentials: [],
  decryptedWebcalSubscriptions: [],
  isUnlocked: false,
  hasPreconfiguredAccounts: false,
  hasPreconfiguredWebcal: false,

  /**
   * Load the config file. Call once on app mount.
   */
  loadConfigFile: async () => {
    const document = await loadConfigDocument()
    if (get().configLoaded) return
    if (get().perUser && !document.perUser) {
      set({ configLoaded: true, runtimeSignIn: 'required' })
      return
    }
    await installConfig(document)
  },

  signIn: async (username, password) => {
    const result = await signInToRuntimeConfig(username, password)
    if (typeof result === 'string') return result
    if (result.perUser || get().perUser) {
      if (!result.verifiedUser) return 'unavailable'
      const binding = await bindHostedProfile(result.verifiedUser)
      if (binding !== 'ok') return binding
    }
    await installConfig(
      result,
      result.quickStart && result.config?.unlockWithSignIn ? password : undefined
    )
    return 'ok'
  },

  setRuntimeSignInOpen: (open) => {
    if (!get().perUser && get().runtimeSignIn) {
      set({ runtimeSignIn: open ? 'required' : 'dismissed' })
    }
  },

  /**
   * Unlock with master password. Returns true if successful.
   */
  unlock: async (masterPassword: string) => {
    const { config } = get()

    if (!config || config.credentialMode === 'plaintext') {
      return false
    }

    try {
      // Try to decrypt all accounts
      const decrypted: DecryptedCredential[] = []

      for (const account of config.accounts) {
        const [url, username, password] = await Promise.all([
          decryptWithMasterPassword(account.url, masterPassword),
          decryptWithMasterPassword(account.username, masterPassword),
          decryptWithMasterPassword(account.password, masterPassword),
        ])

        const customHeaders: Record<string, string> = {}
        for (const [name, value] of Object.entries(account.headers ?? {})) {
          customHeaders[name] = await decryptWithMasterPassword(value, masterPassword)
        }
        decrypted.push({
          url,
          username,
          password,
          customHeaders: validateCustomHeaders(customHeaders),
          proxyUrl: account.proxyUrl,
        })
      }

      const decryptedWebcal: DecryptedWebcalSubscription[] = []
      for (const webcal of config.webcalSubscriptions) {
        const url = await decryptWithMasterPassword(webcal.url, masterPassword)
        decryptedWebcal.push({
          name: webcal.name,
          url,
          refreshIntervalMinutes: webcal.refreshIntervalMinutes,
          proxyUrl: webcal.proxyUrl,
        })
      }

      // All decrypted successfully
      // A password reused for server sign-in must never be remembered here.
      const rememberedPassword = config.unlockWithSignIn ? null : masterPassword
      await setMasterPassword(rememberedPassword)
      set({
        masterPassword: rememberedPassword,
        decryptedCredentials: decrypted,
        decryptedWebcalSubscriptions: decryptedWebcal,
        isUnlocked: true,
      })

      return true
    } catch {
      // Wrong password or corrupted data
      return false
    }
  },

  /**
   * Lock — clear decrypted credentials from memory.
   */
  lock: async () => {
    if (get().config?.credentialMode === 'plaintext') return
    // Revoke push immediately. A slow DELETE must not delay clearing the profile.
    const cleanup = stopDesktopPush()
    await setMasterPassword(null)
    set({
      masterPassword: null,
      decryptedCredentials: [],
      decryptedWebcalSubscriptions: [],
      isUnlocked: false,
    })
    if (cleanup) await cleanup
  },

  /**
   * Get decrypted credential for an account (by URL + username).
   */
  getCredential: (accountUrl: string, username: string) => {
    const { decryptedCredentials } = get()
    return decryptedCredentials.find((c) => c.url === accountUrl && c.username === username) ?? null
  },

  /**
   * Get all decrypted credentials.
   */
  getDecryptedCredentials: () => {
    return get().decryptedCredentials
  },
}))

async function installConfig(
  {
    config,
    linkSchemes,
    attendeeSuggestions,
    requiresSignIn,
    perUser,
    quickStart,
    runtimeConfigFailed,
  }: LoadedConfig,
  signInPassword?: string
): Promise<void> {
  const plaintext = config?.credentialMode === 'plaintext'
  if (plaintext) await setMasterPassword(null)

  useConfigStore.setState({
    config,
    linkSchemes,
    attendeeSuggestions,
    configLoaded: true,
    runtimeConfigFailed: Boolean(runtimeConfigFailed),
    perUser: Boolean(perUser),
    quickStart: Boolean(quickStart),
    checkingMasterPassword: config !== null && !plaintext,
    masterPassword: null,
    isUnlocked: plaintext,
    decryptedCredentials: plaintext
      ? config.accounts.map(({ url, username, password, headers, proxyUrl }) => ({
          url,
          username,
          password,
          customHeaders: headers,
          proxyUrl,
        }))
      : [],
    decryptedWebcalSubscriptions: plaintext ? config.webcalSubscriptions : [],
    runtimeSignIn: requiresSignIn ? 'required' : null,
    hasPreconfiguredAccounts: Boolean(config?.accounts.length),
    hasPreconfiguredWebcal: Boolean(config?.webcalSubscriptions.length),
  })

  if (config && !plaintext) {
    try {
      const password = config.unlockWithSignIn ? signInPassword : await getStoredMasterPassword()
      if (password) await useConfigStore.getState().unlock(password)
    } finally {
      useConfigStore.setState({ checkingMasterPassword: false })
    }
  }
}

// ─── Persist master password ─────────────────────────────────────────────────

async function setMasterPassword(password: string | null): Promise<void> {
  await setStoredMasterPassword(password)
}
