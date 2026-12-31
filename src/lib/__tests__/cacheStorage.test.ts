import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rows = new Map<string, string>()
const failing = { read: false, write: false }

vi.mock('dexie', () => {
  const entries = {
    get: async (name: string) => {
      if (failing.read) throw new Error('read failed')
      const value = rows.get(name)
      return value === undefined ? undefined : { name, value }
    },
    delete: async (name: string) => void rows.delete(name),
    clear: async () => {
      if (failing.write) throw new Error('clear failed')
      rows.clear()
    },
    count: async () => rows.size,
  }
  // The table is assigned from `stores()`, as Dexie does: a field on the fake
  // would be shadowed by the subclass's own `entries` declaration.
  /** The raw transaction writes go through, completing on the next tick. */
  const transaction = (): unknown => {
    const pending: { name: string; value: string }[] = []
    const tx = {
      error: null as DOMException | null,
      oncomplete: () => {},
      onabort: () => {},
      objectStore: () => ({ put: (row: { name: string; value: string }) => pending.push(row) }),
      commit: () => {
        queueMicrotask(() => {
          if (failing.write) {
            tx.error = new DOMException('full', 'QuotaExceededError')
            tx.onabort()
            return
          }
          for (const { name, value } of pending) rows.set(name, value)
          tx.oncomplete()
        })
      },
    }
    return tx
  }
  class FakeDexie {
    isOpen = (): boolean => true
    backendDB = (): unknown => ({ transaction })
    version(): { stores: () => void } {
      return { stores: () => Object.assign(this, { entries }) }
    }
  }
  return { default: FakeDexie }
})

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const local = new Map<string, string>()

/** A fresh copy of the module, as after a page load. */
async function load(): Promise<typeof import('@/lib/cacheStorage')> {
  vi.resetModules()
  return import('@/lib/cacheStorage')
}

describe('cacheStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  beforeEach(() => {
    rows.clear()
    local.clear()
    failing.read = false
    failing.write = false
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('indexedDB', {})
    vi.mocked(localStorage.getItem).mockImplementation((key) => local.get(key) ?? null)
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => void local.set(key, value))
    vi.mocked(localStorage.removeItem).mockImplementation((key) => void local.delete(key))
  })

  it('keeps a browsing tab read-only through the final refresh before handover', async () => {
    const cache = await load()
    const tabs = await import('@/lib/tabSession')
    const writer = vi.spyOn(tabs, 'isWriter').mockReturnValue(false)
    const name = 'calino-storage'
    rows.set(name, 'old')
    local.set(name, 'current')

    expect(await cache.cacheStorage.getItem(name)).toBe('current')
    await cache.prepareWriter(async () => {
      expect(await cache.cacheStorage.getItem(name)).toBe('current')
      cache.cacheStorage.setItem(name, 'stale')
      cache.cacheStorage.removeItem(name)
      await expect(cache.clearCacheStorage()).rejects.toThrow()
    })
    expect(await cache.isCacheSaved(name)).toBe(false)
    expect(local.get(name)).toBe('current')
    expect(rows.get(name)).toBe('old')
    expect(rows.has(name + ':replaced')).toBe(false)

    writer.mockReturnValue(true)
    cache.cacheStorage.setItem(name, 'updated')
    expect(local.get(name)).toBe('updated')
    expect(await cache.isCacheSaved(name)).toBe(true)
  })

  it('moves a localStorage entry to IndexedDB and reports it as possibly incomplete', async () => {
    local.set('calino-storage', 'old')
    const cache = await load()

    expect(await cache.cacheStorage.getItem('calino-storage')).toBe('old')
    expect(rows.get('calino-storage')).toBe('old')
    expect(local.has('calino-storage')).toBe(false)
    expect(cache.isCacheIncomplete('calino-storage')).toBe(true)
  })

  it('trusts an entry read back from IndexedDB', async () => {
    rows.set('calino-storage', 'saved')
    const cache = await load()

    expect(await cache.cacheStorage.getItem('calino-storage')).toBe('saved')
    expect(cache.isCacheIncomplete('calino-storage')).toBe(false)
  })

  it('prefers a localStorage entry written after a downgrade', async () => {
    rows.set('calino-storage', 'stale')
    local.set('calino-storage', 'newer')
    const cache = await load()

    expect(await cache.cacheStorage.getItem('calino-storage')).toBe('newer')
    expect(rows.get('calino-storage')).toBe('newer')
    expect(rows.get('calino-storage:replaced')).toBe('stale')
  })

  it('keeps using localStorage when the move fails', async () => {
    local.set('calino-storage', 'old')
    failing.write = true
    const cache = await load()

    expect(await cache.cacheStorage.getItem('calino-storage')).toBe('old')
    expect(cache.isCacheIncomplete('calino-storage')).toBe(true)
    expect(local.get('calino-storage')).toBe('old')
    cache.cacheStorage.setItem('calino-storage', 'edited')
    expect(local.get('calino-storage')).toBe('edited')
  })

  it('ignores writes made before the entry has been read', async () => {
    rows.set('calino-storage', 'saved')
    const cache = await load()

    cache.cacheStorage.setItem('calino-storage', 'empty defaults')

    expect(await cache.isCacheSaved('calino-storage')).toBe(true)
    expect(rows.get('calino-storage')).toBe('saved')
  })

  it('writes the latest value and confirms it is saved', async () => {
    const cache = await load()
    await cache.cacheStorage.getItem('calino-storage')

    cache.cacheStorage.setItem('calino-storage', 'one')
    cache.cacheStorage.setItem('calino-storage', 'two')

    expect(await cache.isCacheSaved('calino-storage')).toBe(true)
    expect(rows.get('calino-storage')).toBe('two')
  })

  it('reports a failed write as unsaved until a later one succeeds', async () => {
    const cache = await load()
    await cache.cacheStorage.getItem('calino-storage')

    failing.write = true
    cache.cacheStorage.setItem('calino-storage', 'one')
    expect(await cache.isCacheSaved('calino-storage')).toBe(false)

    failing.write = false
    cache.cacheStorage.setItem('calino-storage', 'two')
    expect(await cache.isCacheSaved('calino-storage')).toBe(true)
  })

  it('does not overwrite an entry it could not read', async () => {
    const first = await load()
    await first.cacheStorage.getItem('calino-storage')
    first.cacheStorage.setItem('calino-storage', 'saved')
    await first.isCacheSaved('calino-storage')

    failing.read = true
    const cache = await load()
    expect(await cache.cacheStorage.getItem('calino-storage')).toBeNull()
    cache.cacheStorage.setItem('calino-storage', 'empty defaults')

    expect(await cache.isCacheSaved('calino-storage')).toBe(false)
    expect(rows.get('calino-storage')).toBe('saved')
  })

  it('does not replace saved data when IndexedDB disappears', async () => {
    local.set('calino-cache-saved:calino-storage', '1')
    vi.stubGlobal('indexedDB', undefined)
    const cache = await load()
    expect(cache.cacheStorage.getItem('calino-storage')).toBeNull()
    expect(cache.cacheBlocked()).toBe(true)
    cache.cacheStorage.setItem('calino-storage', 'empty')
    expect(local.has('calino-storage')).toBe(false)
    await expect(cache.clearCacheStorage()).rejects.toThrow()
  })

  it('reports a failed reset and continues saving', async () => {
    const cache = await load()
    await cache.cacheStorage.getItem('calino-storage')
    failing.write = true
    await expect(cache.clearCacheStorage()).rejects.toThrow('clear failed')
    failing.write = false
    cache.cacheStorage.setItem('calino-storage', 'edited')
    expect(await cache.isCacheSaved('calino-storage')).toBe(true)
    expect(rows.get('calino-storage')).toBe('edited')
  })

  it('refuses writes once cleared', async () => {
    const cache = await load()
    await cache.cacheStorage.getItem('calino-storage')
    cache.cacheStorage.setItem('calino-storage', 'saved')

    await cache.clearCacheStorage()
    cache.cacheStorage.setItem('calino-storage', 'rewritten')

    expect(await cache.isCacheSaved('calino-storage')).toBe(true)
    expect(rows.size).toBe(0)
  })
})
