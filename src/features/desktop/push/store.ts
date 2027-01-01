/**
 * Push settings, keys and registrations for this browser profile.
 *
 * Kept out of localStorage and the settings stores on purpose: those are
 * exported, synced between devices and announced to other tabs. An endpoint is
 * a bearer secret, and a registration only makes sense on the device that owns it.
 */
import Dexie, { type EntityTable } from 'dexie'
import type { Receiver } from './encryption'
import { PushError } from './errors'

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
  /** Server resources this device created. All but `active` await removal. */
  locations: string[]
  /** When the server drops each of them by itself. */
  ends: Record<string, number>
  /** The one in use. The server confirmed it, and nobody tried to remove it. */
  active?: string
  /** When to renew `active`. */
  renew: number
  /** A POST with an unknown outcome. Do not repeat it before this time. */
  pending?: number
  /** Per-location DELETE intent. On recovery, assume dispatch until this deadline. */
  deleting?: Record<string, number>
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

let generation = 0
let wiping: Promise<void> = Promise.resolve()
const writes = new Set<Promise<void>>()

/** Every write goes through here, so that none can undo a wipe. */
function write(task: (check: () => void) => Promise<unknown>): Promise<void> {
  const started = generation
  const check = () => {
    if (started !== generation) throw new PushError('stale')
  }
  const result = (async () => {
    await wiping.catch(() => {})
    check()
    await task(check)
  })()
  writes.add(result)
  const done = () => void writes.delete(result)
  result.then(done, done)
  return result
}

export async function loadConfig(): Promise<PushConfig> {
  const saved = (await exists()) ? await db.config.get('config') : undefined
  return { origin: saved?.origin ?? '', accounts: saved?.accounts ?? [] }
}
export const saveConfig = ({ origin, accounts }: PushConfig) =>
  write(() => db.config.put({ id: 'config', origin, accounts }))
export const loadRecords = async () => ((await exists()) ? db.records.toArray() : [])

export const saveRecord = (record: PushRecord) =>
  write(async (check) => {
    try {
      await db.records.put(record)
    } catch (error) {
      // Some WebKit builds cannot store a non-extractable key. Keep it in memory
      // rather than make it extractable. Cleanup after a restart still works.
      if (!record.receiver || !/DataCloneError/.test(String(error))) throw error
      check()
      await db.records.put({ ...record, receiver: undefined })
    }
  })
export const deleteRecord = (id: string) => write(() => db.records.delete(id))

/** Nothing asked for before this call is stored after it, however slow it was. */
export function wipePushStorage(): Promise<void> {
  generation++
  const before = wiping
  // Taken now: a write asked for from here on waits for this wipe instead.
  const running = [...writes]
  wiping = (async () => {
    await before.catch(() => {})
    await Promise.allSettled(running)
    if (await exists()) await db.delete({ disableAutoOpen: false })
  })()
  return wiping
}
