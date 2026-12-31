// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { assertBundledConfig } from '../bundledConfig'

describe('build-time configuration', () => {
  const encrypted = { ciphertext: 'encrypted', iv: 'iv', salt: 'salt' }
  const account = { name: 'Display', url: encrypted, username: encrypted, password: encrypted }
  it('accepts existing encrypted accounts, feeds and metadata-only setups', () => {
    assertBundledConfig({ version: 1, linkSchemes: { obsidian: 'Obsidian' } })
    assertBundledConfig({
      version: 1,
      accounts: [
        { ...account, headers: { 'X-Key': encrypted }, proxyUrl: 'https://proxy.example.org' },
      ],
      webcalSubscriptions: [{ name: 'Home', url: encrypted }],
    })
  })

  it.each([
    { credentialMode: 'plaintext' },
    { accounts: [account, { ...account, password: 'fixture-secret' }] },
    { accounts: [{ ...account, username: 'fixture-secret' }] },
    { accounts: [{ ...account, url: 'fixture-secret' }] },
    { accounts: [{ ...account, headers: { 'X-Key': 'fixture-secret' } }] },
    { webcalSubscriptions: [{ url: 'fixture-secret' }] },
  ])('refuses to bundle plaintext without echoing the secret %#', (config) => {
    const build = () => assertBundledConfig({ version: 1, ...config })
    expect(build).toThrow('Refusing to bundle')
    expect(build).not.toThrow('fixture-secret')
  })
})
