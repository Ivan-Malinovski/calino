/**
 * Push settings, keys and registrations for this browser profile.
 *
 * Kept out of localStorage and the settings stores on purpose: those are
 * exported, synced between devices and announced to other tabs. An endpoint is
 * a bearer secret, and a registration only makes sense on the device that owns it.
 */
import Dexie, { type EntityTable } from 'dexie'
import type { Receiver } from './encryption'

export const PUSH_DB_NAME = 'calino-push'

export interface PushConfig {
  /** User-chosen ntfy origin. There is no default provider. */
  origin: string
  /** Accounts opted in on this device. Empty means Off. */
  accounts: string[]
}

/** Everything that must still match before a request may use the credentials. */
export interface Scope {
  credentialId: string
  username: string
  serverUrl: string
  proxyUrl?: string
  /** Changes whenever the stored credential is replaced, even under the same id. */
  revision: string
}

export interface Registration {
  collection: string
  topic: string
  /** Server resources this device created, newest last. Older ones await removal. */
  locations: string[]
  expires: number
  renew: number
  /** A POST with an unknown outcome. Do not repeat it before this time. */
  pending?: number
}

export interface PushRecord {
  id: string
  accountId: string
  scope: Scope
  origin: string
  endpoint: string
  /** Missing if this browser cannot store non-extractable keys. */
  receiver?: Receiver
  created: number
  /** Only kept to remove what is left on the server. */
  retired?: boolean
  registrations: Registration[]
}

class PushDatabase extends Dexie {
  config!: EntityTable<PushConfig & { id: string }, 'id'>
  records!: EntityTable<PushRecord, 'id'>
  constructor() {
    super(PUSH_DB_NAME)
    this.version(1).stores({ config: 'id', records: 'id' })
  }
}
const db = new PushDatabase()
// Opening creates the database. Leave no trace in profiles that never used push.
// Dexie rejects if the browser has no IndexedDB at all, and then nothing is stored.
const exists = async () => typeof indexedDB !== 'undefined' && Dexie.exists(PUSH_DB_NAME)

export async function loadConfig(): Promise<PushConfig> {
  const saved = (await exists()) ? await db.config.get('config') : undefined
  return { origin: saved?.origin ?? '', accounts: saved?.accounts ?? [] }
}
export async function saveConfig({ origin, accounts }: PushConfig) {
  await db.config.put({ id: 'config', origin, accounts })
}
export const loadRecords = async () => ((await exists()) ? db.records.toArray() : [])

export async function saveRecord(record: PushRecord) {
  try {
    await db.records.put(record)
  } catch (error) {
    // Some WebKit builds cannot store a non-extractable key. Keep it in memory
    // rather than make it extractable. Cleanup after a restart still works.
    if (!record.receiver || !/DataCloneError/.test(String(error))) throw error
    await db.records.put({ ...record, receiver: undefined })
  }
}
export const deleteRecord = (id: string) => db.records.delete(id)
export async function wipePushStorage() {
  if (await exists()) await db.delete({ disableAutoOpen: false })
}
