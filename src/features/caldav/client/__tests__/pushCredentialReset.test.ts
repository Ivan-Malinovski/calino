import { beforeEach, describe, expect, it, vi } from 'vitest'

const gate = vi.hoisted(() => ({ release: undefined as (() => void) | undefined, started: false }))
vi.mock('@/lib/crypto', () => ({
  encryptPassword: async () => {
    gate.started = true
    await new Promise<void>((resolve) => {
      gate.release = resolve
    })
    return { iv: 'sample', ciphertext: 'sample' }
  },
  decryptPassword: async () => 'synthetic',
  isEncryptedPassword: (value: unknown) => typeof value === 'object' && value !== null,
}))

import { deleteCredential, getCredentialById, pushCredentialRevision } from '../credentials'

const KEY = 'calino_caldav_credentials'
const legacy = { id: 'old', serverUrl: 'https://dav.invalid/', username: 'user', password: 'synthetic' }
const replacement = { ...legacy, password: { iv: 'new', ciphertext: 'new' } }

describe('legacy credential migration with concurrent changes', () => {
  beforeEach(() => {
    gate.started = false
    gate.release = undefined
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
    gate.release!()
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
    gate.release!()
    expect(await job).toBeUndefined()
    expect(localStorage.getItem(KEY)).toBe('[]')
  })

  it('does not overwrite replacement data after an edit during encryption', async () => {
    const job = getCredentialById('old')
    expect(gate.started).toBe(true)
    const changed = JSON.stringify([replacement])
    localStorage.setItem(KEY, changed)
    gate.release!()
    expect(await job).toBeUndefined()
    expect(localStorage.getItem(KEY)).toBe(changed)
    expect(await pushCredentialRevision('old')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('migrates only an unchanged snapshot', async () => {
    const job = pushCredentialRevision('old')
    expect(gate.started).toBe(true)
    gate.release!()
    expect(await job).toMatch(/^[a-f0-9]{64}$/)
    expect(localStorage.getItem(KEY)).not.toContain('synthetic')
  })
})
