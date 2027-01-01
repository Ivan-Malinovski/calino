import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  pushCredentialRevision,
  deleteCredential,
  getAllCredentials,
  saveCredentials,
  updateCredential,
} from '../credentials'

describe('credentials', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('Bug 36: JSON.parse failure warnings', () => {
    it('logs a warning when stored credentials are corrupted JSON', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const localStorageMock = {
        getItem: vi.fn().mockReturnValue('not-valid-json{{'),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
        key: vi.fn(),
        length: 0,
      }
      Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true })
      Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, writable: true })

      const result = await getAllCredentials()

      expect(result).toEqual([])
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy.mock.calls[0][0]).toContain('[CalDAV]')
      expect(warnSpy.mock.calls[0][0]).toContain('credentials')
      expect(warnSpy.mock.calls[0][0]).toContain('Failed to parse')

      warnSpy.mockRestore()
    })

    it('returns empty array when localStorage is empty', async () => {
      const localStorageMock = {
        getItem: vi.fn().mockReturnValue(null),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
        key: vi.fn(),
        length: 0,
      }
      Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true })
      Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, writable: true })

      const result = await getAllCredentials()

      expect(result).toEqual([])
    })

    it('returns parsed credentials when JSON is valid', async () => {
      const validData = JSON.stringify([
        { id: '1', serverUrl: 'https://example.com', username: 'user', password: 'pass' },
      ])
      const localStorageMock = {
        getItem: vi.fn().mockReturnValue(validData),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
        key: vi.fn(),
        length: 0,
      }
      Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true })
      Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, writable: true })

      const result = await getAllCredentials()

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe('1')
    })
  })
})

describe('pushCredentialRevision', () => {
  const login = { serverUrl: 'https://dav.invalid/', username: 'user', password: 'synthetic' }
  beforeEach(() => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    }
    Object.defineProperty(globalThis, 'localStorage', { value: storage, writable: true })
  })

  it('changes whenever a credential is replaced under the same id', async () => {
    const { id } = await saveCredentials(login)
    const first = await pushCredentialRevision(id)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(await pushCredentialRevision(id)).toBe(first)
    await saveCredentials({ ...login, username: 'other' })
    expect(await pushCredentialRevision(id)).toBe(first)
    await updateCredential(id, { password: 'replaced' })
    const second = await pushCredentialRevision(id)
    expect(second).not.toBe(first)
    await updateCredential(id, { customHeaders: { 'X-Synthetic': 'value' } })
    expect(await pushCredentialRevision(id)).not.toBe(second)
    deleteCredential(id)
    expect(await pushCredentialRevision(id)).toBeUndefined()
  })

  it('never derives a revision from a plaintext password', async () => {
    localStorage.setItem('calino_caldav_credentials', JSON.stringify([{ id: 'old', ...login }]))
    const revision = await pushCredentialRevision('old')
    expect(revision).toMatch(/^[0-9a-f]{64}$/)
    expect(await pushCredentialRevision('old')).toBe(revision)
    expect(localStorage.getItem('calino_caldav_credentials')).not.toContain('synthetic')
  })
})
