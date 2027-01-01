import { beforeEach, describe, expect, it, vi } from 'vitest'

const gate = vi.hoisted(() => ({ releases: [] as (() => void)[], started: false }))
vi.mock('@/lib/crypto', () => ({
  encryptPassword: async () => {
    gate.started = true
    await new Promise<void>((resolve) => {
      gate.releases.push(resolve)
    })
    return { iv: 'sample', ciphertext: 'sample' }
  },
  decryptPassword: async (value: { ciphertext: string }) =>
    value.ciphertext === 'new' ? 'replacement' : 'synthetic',
  isEncryptedPassword: (value: unknown) => typeof value === 'object' && value !== null,
}))

import { deleteCredential, getCredentialById, pushCredentialRevision } from '../credentials'

const KEY = 'calino_caldav_credentials'
const legacy = { id: 'old', serverUrl: 'https://dav.invalid/', username: 'user', password: 'synthetic' }
const replacement = { ...legacy, password: { iv: 'new', ciphertext: 'new' } }

describe('legacy credential migration with concurrent changes', () => {
  beforeEach(() => {
    gate.started = false
    gate.releases.length = 0
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      clear: () => values.clear(),
      removeItem: (key: string) => void values.delete(key),
    }
    Object.defineProperty(globalThis, 'localStorage', { value: storage, writable: true })
    localStorage.setItem(KEY, JSON.stringify([legacy]))
  })

  it('does not resurrect a plaintext credential after reset while migrating', async () => {
    const job = pushCredentialRevision('old')
    expect(gate.started).toBe(true)
    localStorage.clear()
    gate.releases[0]()
    const revision = await job
    expect({ revision, remaining: localStorage.getItem(KEY) }).toEqual({
      revision: undefined,
      remaining: null,
    })
  })

  it('does not resurrect a deleted credential or return its password', async () => {
    const job = getCredentialById('old')
    expect(gate.started).toBe(true)
    deleteCredential('old')
    gate.releases[0]()
    expect(await job).toBeUndefined()
    expect(localStorage.getItem(KEY)).toBe('[]')
  })

  it('does not overwrite replacement data after an edit during encryption', async () => {
    const job = getCredentialById('old')
    expect(gate.started).toBe(true)
    const changed = JSON.stringify([replacement])
    localStorage.setItem(KEY, changed)
    gate.releases[0]()
    expect(await job).toMatchObject({ password: 'replacement' })
    expect(localStorage.getItem(KEY)).toBe(changed)
    expect(await pushCredentialRevision('old')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('lets concurrent startup readers resolve after one migrates the same credential', async () => {
    const first = getCredentialById('old')
    const second = getCredentialById('old')
    expect(gate.releases).toHaveLength(2)
    gate.releases[0]()
    expect(await first).toMatchObject({ password: 'synthetic' })
    const current = localStorage.getItem(KEY)
    gate.releases[1]()
    expect(await second).toMatchObject({ password: 'synthetic' })
    expect(localStorage.getItem(KEY)).toBe(current)
  })

  it('keeps an unrelated concurrent account addition unchanged', async () => {
    const job = pushCredentialRevision('old')
    const other = { ...replacement, id: 'other' }
    const changed = JSON.stringify([legacy, other])
    localStorage.setItem(KEY, changed)
    gate.releases[0]()
    expect(await job).toBeUndefined()
    expect(localStorage.getItem(KEY)).toBe(changed)
  })

  it('migrates only an unchanged snapshot', async () => {
    const job = pushCredentialRevision('old')
    expect(gate.started).toBe(true)
    gate.releases[0]()
    expect(await job).toMatch(/^[a-f0-9]{64}$/)
    expect(localStorage.getItem(KEY)).not.toContain('synthetic')
  })
})
