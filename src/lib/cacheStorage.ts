/**
 * IndexedDB-backed persistence for the event and contact caches.
 *
 * Those two zustand slices grow with the server's contents, and localStorage's
 * ~5MB quota cannot hold a large account (#336). Everything else stays in
 * localStorage: it is small, and most of it is read synchronously.
 *
 * Reading is asynchronous, so `main.tsx` holds the first render until both
 * stores have hydrated.
 */

import { isWriter, cacheCommitted, cacheReset } from './tabSession'
import Dexie, { type EntityTable } from 'dexie'
import type { StateStorage } from 'zustand/middleware'
import { reportStorageError, safeLocalStorage } from './storage'

export const CACHE_DB_NAME = 'calino-cache'

interface CacheRecord {
  name: string
  value: string
}

class CacheDatabase extends Dexie {
  entries!: EntityTable<CacheRecord, 'name'>

  constructor() {
    super(CACHE_DB_NAME)
    this.version(1).stores({ entries: 'name' })
  }
}

const db = new CacheDatabase()

/**
 * Where writes for an entry go, decided by its first read:
 * - `db`: IndexedDB.
 * - `local`: localStorage, because IndexedDB is unusable here.
 * - `blocked`: nowhere. The stored copy could not be read, so anything written
 *   now would replace real data with an empty store.
 */
type Target = 'db' | 'local' | 'blocked'

const targets = new Map<string, Target>()
const queued = new Map<string, string>()
const inFlight = new Set<Promise<void>>()
const unsaved = new Set<string>()
const incomplete = new Set<string>()
let cleared = false
let preparing = false
const lastSaved = new Map<string, string>()

/** The exclusive lock is held, but UI writes stay gated during the final read. */
export async function prepareWriter(read: () => Promise<void>): Promise<void> {
  preparing = true
  try {
    await read()
  } finally {
    preparing = false
  }
}

export function cacheStatus(): 'failed' | 'saving' | undefined {
  if (cleared || unsaved.size || cacheBlocked()) return 'failed'
  if (queued.size || inFlight.size) return 'saving'
}

/** Records that IndexedDB has held an entry, so a later failed read is not mistaken for "empty". */
const markerKey = (name: string): string => `calino-cache-saved:${name}`

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined'
  } catch {
    return false
  }
}

/**
 * Written through a raw transaction for its `commit()`. Left to commit by
 * itself, a transaction waits for this page to handle the result, and a large
 * one is thrown away if the page reloads or closes first.
 */
function write(name: string, value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.backendDB().transaction('entries', 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.objectStore('entries').put({ name, value })
    transaction.commit?.()
  })
}

async function put(name: string, value: string): Promise<void> {
  // No `await` once open: the write has to be issued in the caller's task.
  if (!db.isOpen()) await db.open()
  await write(name, value)
  cacheCommitted(name)
  if (!name.endsWith(':replaced') && safeLocalStorage.getItem(markerKey(name)) === null) {
    safeLocalStorage.setItem(markerKey(name), '1')
  }
}

async function load(name: string, local: string | null): Promise<string | null> {
  // A localStorage copy is always the newest one: it was written by a version
  // from before the move, possibly after a downgrade. Take it over, and remove
  // it only once IndexedDB holds it.
  if (local !== null) {
    incomplete.add(name)
    try {
      // After a downgrade that copy can hold less than the one it replaces,
      // including events that exist nowhere else, so set the old one aside.
      const previous = await db.entries.get(name)
      if (previous) await put(`${name}:replaced`, previous.value)
      await put(name, local)
      if (safeLocalStorage.getItem(name) === local) safeLocalStorage.removeItem(name)
      // A newer local snapshot (another tab) must never be silently discarded.
      if (safeLocalStorage.getItem(name) !== null)
        throw new Error('Legacy cache changed during migration')
      targets.set(name, 'db')
    } catch (error) {
      console.warn(`[cache] Could not move "${name}" to IndexedDB:`, error)
      targets.set(name, 'local')
      return safeLocalStorage.getItem(name) ?? local
    }
    return local
  }

  try {
    const record = await db.entries.get(name)
    targets.set(name, 'db')
    if (!record) incomplete.add(name)
    return record?.value ?? null
  } catch (error) {
    return unavailable(name, error)
  }
}

function unavailable(name: string, error: unknown): null {
  incomplete.add(name)
  if (safeLocalStorage.getItem(markerKey(name)) === null) targets.set(name, 'local')
  else blockCache(name, error)
  return null
}

/** Never start sync or accept edits against empty defaults after a read failure. */
export function blockCache(name: string, error: unknown): void {
  targets.set(name, 'blocked')
  unsaved.add(name)
  reportStorageError(name, error)
}

export function cacheBlocked(): boolean {
  return Array.from(targets.values()).includes('blocked')
}

function writeLocal(name: string, value: string): void {
  try {
    localStorage.setItem(name, value)
    cacheCommitted(name)
    unsaved.delete(name)
  } catch (error) {
    unsaved.add(name)
    reportStorageError(name, error)
  }
}

function flush(): void {
  for (const [name, value] of queued) {
    const saving = put(name, value).then(
      () => {
        unsaved.delete(name)
      },
      (error: unknown) => {
        lastSaved.delete(name)
        unsaved.add(name)
        reportStorageError(name, error)
      }
    )
    inFlight.add(saving)
    void saving.finally(() => inFlight.delete(saving))
  }
  queued.clear()
}

export const cacheStorage: StateStorage = {
  getItem(name) {
    lastSaved.delete(name)
    if (!isWriter() && !preparing) return readCache(name)
    const local = safeLocalStorage.getItem(name)
    // A previous writer that could not migrate kept using localStorage.
    // Keep that target on handover. The next cold start can retry migration.
    if (preparing && local !== null) {
      targets.set(name, 'local')
      return local
    }
    // Stays synchronous without IndexedDB, so hydration does too.
    if (!hasIndexedDb()) {
      if (local === null) return unavailable(name, new Error('IndexedDB unavailable'))
      incomplete.add(name)
      targets.set(name, 'local')
      return local
    }
    return load(name, local)
  },

  setItem(name, value) {
    if (!isWriter()) return
    const target = targets.get(name)
    // No target yet means the entry has not been read, so the store still holds
    // its empty defaults.
    if (cleared || target === undefined || target === 'blocked') return
    if (target === 'local') {
      writeLocal(name, value)
      return
    }
    // Navigation and previews can trigger Zustand persistence with identical data.
    if (lastSaved.get(name) === value) return
    lastSaved.set(name, value)
    // Every value is a full snapshot, so only the latest of a burst matters.
    if (queued.size === 0) queueMicrotask(flush)
    queued.set(name, value)
  },

  removeItem(name) {
    if (!isWriter()) return
    lastSaved.delete(name)
    queued.delete(name)
    safeLocalStorage.removeItem(name)
    if (targets.get(name) === 'db') {
      db.entries.delete(name).catch((error: unknown) => reportStorageError(name, error))
    }
  },
}

/** Waits for outstanding writes, then says whether the latest state of `name` is on disk. */
export async function isCacheSaved(name: string): Promise<boolean> {
  flush()
  await Promise.all(inFlight)
  return isWriter() && !unsaved.has(name)
}

/**
 * True when what was loaded for `name` may be missing data the server has
 * already reported, so incremental sync cursors cannot be trusted.
 */
export function isCacheIncomplete(name: string): boolean {
  return incomplete.has(name)
}

/** Reads an entry without taking it over, for contexts that never write it. */
export async function readCache(name: string): Promise<string | null> {
  const local = safeLocalStorage.getItem(name)
  if (local !== null) return local
  if (!hasIndexedDb()) {
    if (safeLocalStorage.getItem(markerKey(name)) !== null) throw new Error('IndexedDB unavailable')
    return null
  }
  return (await db.entries.get(name))?.value ?? null
}

export async function hasCachedData(): Promise<boolean> {
  return (await db.entries.count()) > 0
}

/** Empties the cache and refuses further writes. The caller reloads the page. */
export async function clearCacheStorage(): Promise<void> {
  if (!isWriter()) throw new Error('Editing is active in another tab')
  if (!hasIndexedDb()) {
    if (
      ['calino-storage', 'calino-contacts'].some(
        (name) => safeLocalStorage.getItem(markerKey(name)) !== null
      )
    ) {
      throw new Error('Cannot clear an unavailable cache')
    }
    cleared = true
    return
  }
  // Fence writes while clearing. On failure keep using the existing cache.
  flush()
  cleared = true
  try {
    await Promise.all(inFlight)
    await db.entries.clear()
    cacheReset()
  } catch (error) {
    cleared = false
    throw error
  }
}

/** Lets startup wait for a persisted store, whether or not its hydration succeeds. */
export function createHydrationGate(): { hydrated: Promise<void>; settle: () => void } {
  let settle: () => void = () => {}
  const hydrated = new Promise<void>((resolve) => {
    settle = resolve
  })
  return { hydrated, settle }
}
