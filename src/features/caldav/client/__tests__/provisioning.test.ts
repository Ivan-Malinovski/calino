import { describe, expect, it } from 'vitest'
import { resolveProvisioningProxy } from '../provisioning'

describe('resolveProvisioningProxy', () => {
  it('passes a configured proxy through on the web', () => {
    expect(
      resolveProvisioningProxy({
        proxyUrl: 'https://proxy.example',
        native: false,
      })
    ).toEqual({ proxyUrl: 'https://proxy.example' })
  })

  it('drops the proxy on native builds, which have no CORS layer', () => {
    expect(
      resolveProvisioningProxy({
        proxyUrl: 'https://proxy.example',
        native: true,
      })
    ).toEqual({ ignoredBecause: 'native' })
  })

  it('drops the proxy when custom gateway headers are configured', () => {
    expect(
      resolveProvisioningProxy({
        proxyUrl: 'https://proxy.example',
        customHeaders: { 'CF-Access-Client-Id': 'id' },
        native: false,
      })
    ).toEqual({ ignoredBecause: 'custom-headers' })
  })

  it('returns nothing when the account has no proxy', () => {
    expect(resolveProvisioningProxy({ native: false })).toEqual({})
    expect(resolveProvisioningProxy({ native: false, customHeaders: { 'X-Token': 't' } })).toEqual(
      {}
    )
  })
})
