import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { CalDAVCredentials } from '../types'
import { createUuid } from '@/lib/uuid'
import { validateCustomHeaders } from './customHeaders'
import {
  encryptPassword,
  decryptPassword,
  isEncryptedPassword,
  type EncryptedData,
} from '@/lib/crypto'

const CREDENTIALS_KEY = 'calino_caldav_credentials'

interface StoredCredential {
  id: string
  serverUrl: string
  username: string
  password: string | EncryptedData
  customHeaders?: Record<string, EncryptedData>
}

export async function saveCredentials(
  credentials: Omit<CalDAVCredentials, 'id'>
): Promise<CalDAVCredentials> {
  const stored = getAllStoredCredentials()

  const encryptedPassword = await encryptPassword(credentials.password)
  const customHeaders = validateCustomHeaders(credentials.customHeaders ?? {})
  const encryptedHeaders = Object.fromEntries(
    await Promise.all(
      Object.entries(customHeaders).map(async ([name, value]) => [
        name,
        await encryptPassword(value),
      ])
    )
  )

  const newCredential: StoredCredential = {
    id: createUuid(),
    serverUrl: credentials.serverUrl,
    username: credentials.username,
    password: encryptedPassword,
    customHeaders: encryptedHeaders,
  }

  stored.push(newCredential)
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(stored))

  // Return the CalDAVCredentials with plaintext password for immediate use
  return {
    id: newCredential.id,
    serverUrl: newCredential.serverUrl,
    username: newCredential.username,
    password: credentials.password,
    customHeaders,
  }
}

function getAllStoredCredentials(
  stored = localStorage.getItem(CREDENTIALS_KEY)
): StoredCredential[] {
  if (!stored) return []
  try {
    return JSON.parse(stored) as StoredCredential[]
  } catch {
    console.warn('[CalDAV] Failed to parse stored credentials from localStorage.')
    return []
  }
}

/**
 * Decrypt all stored credentials.
 * Handles migration from legacy plaintext format.
 */
async function readCredentials(
  snapshot: string | null,
  migrate: boolean
): Promise<CalDAVCredentials[] | undefined> {
  const stored = getAllStoredCredentials(snapshot)
  let migrated = false

  const credentials: CalDAVCredentials[] = []

  for (const cred of stored) {
    let password: string

    if (isEncryptedPassword(cred.password)) {
      // New encrypted format — decrypt
      password = await decryptPassword(cred.password)
    } else if (typeof cred.password === 'string') {
      // Legacy plaintext format — decrypt and migrate
      password = cred.password
      if (migrate) {
        cred.password = await encryptPassword(cred.password)
        migrated = true
      }
    } else {
      console.warn('[CalDAV] Unknown password format for credential', cred.id)
      continue
    }

    credentials.push({
      id: cred.id,
      serverUrl: cred.serverUrl,
      username: cred.username,
      password,
      customHeaders: Object.fromEntries(
        await Promise.all(
          Object.entries(cred.customHeaders ?? {}).map(async ([name, encrypted]) => [
            name,
            await decryptPassword(encrypted),
          ])
        )
      ),
    })
  }

  // Encryption/decryption yields. A reset, deletion, edit, or another
  // migration during that wait must not write or return the stale snapshot.
  if (localStorage.getItem(CREDENTIALS_KEY) !== snapshot) return undefined
  if (migrated) {
    localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(stored))
  }

  return credentials
}

export async function getAllCredentials(): Promise<CalDAVCredentials[]> {
  const first = await readCredentials(localStorage.getItem(CREDENTIALS_KEY), true)
  if (first) return first
  // A concurrent startup reader may have completed the same legacy migration.
  // Read the latest state once, without migrating again or resurrecting anything.
  return (await readCredentials(localStorage.getItem(CREDENTIALS_KEY), false)) ?? []
}

/**
 * Get a single credential by ID (async — needs decryption).
 */
export async function getCredentialById(id: string): Promise<CalDAVCredentials | undefined> {
  const credentials = await getAllCredentials()
  return credentials.find((c) => c.id === id)
}

// A password or header rotation can retain both the account and credential IDs.
const revisions = new Map<string, number>()

export function credentialRevision(id: string): number {
  return revisions.get(id) ?? 0
}

/**
 * Identifies one stored version of a credential. Editing an account keeps the
 * credential id, so the id alone cannot tell that the password was replaced.
 * Covers the encrypted entry only, which has a random IV, so it reveals nothing.
 */
export async function pushCredentialRevision(id: string): Promise<string | undefined> {
  const find = () => getAllStoredCredentials().find((c) => c.id === id)
  const entry = find()
  if (entry && !isEncryptedPassword(entry.password)) {
    await getCredentialById(id) // migrates the legacy plaintext format
  }
  return storedRevision(id)
}

export function storedRevision(id: string): string | undefined {
  const entry = getAllStoredCredentials().find((c) => c.id === id)
  if (!entry || !isEncryptedPassword(entry.password)) return
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(entry))))
}

export function deleteCredential(id: string): void {
  const stored = getAllStoredCredentials()
  revisions.delete(id)
  const filtered = stored.filter((c) => c.id !== id)
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(filtered))
}

export async function updateCredential(
  id: string,
  updates: Partial<CalDAVCredentials>
): Promise<void> {
  const stored = getAllStoredCredentials()
  const index = stored.findIndex((c) => c.id === id)
  if (index !== -1) {
    const existing = stored[index]
    stored[index] = {
      ...existing,
      serverUrl: updates.serverUrl ?? existing.serverUrl,
      username: updates.username ?? existing.username,
      password: updates.password ? await encryptPassword(updates.password) : existing.password,
      customHeaders:
        updates.customHeaders === undefined
          ? existing.customHeaders
          : Object.fromEntries(
              await Promise.all(
                Object.entries(validateCustomHeaders(updates.customHeaders)).map(
                  async ([name, value]) => [name, await encryptPassword(value)]
                )
              )
            ),
    }
    localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(stored))
    revisions.set(id, credentialRevision(id) + 1)
  }
}
