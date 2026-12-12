/**
 * Decide which proxy a preconfigured account may use when it is provisioned.
 *
 * The runtime config is shared with native clients (calino-android), where a
 * proxy is meaningless and custom headers may be the only way to reach a DAV
 * server behind an authentication gateway. On the web, a proxy and custom
 * headers cannot be combined (`validateCustomHeaders` throws `proxyConflict`),
 * so the proxy is silently dropped for such an account rather than losing the
 * account during provisioning.
 */
export interface ProvisioningProxyInput {
  proxyUrl?: string
  customHeaders?: Record<string, string>
  /** Capacitor native build or the headless bridge — no browser CORS layer. */
  native: boolean
}

export interface ProvisioningProxyDecision {
  proxyUrl?: string
  /** Why a configured proxy was dropped, for a visible console warning. */
  ignoredBecause?: 'native' | 'custom-headers'
}

export function resolveProvisioningProxy(input: ProvisioningProxyInput): ProvisioningProxyDecision {
  if (!input.proxyUrl) return {}
  if (input.native) return { ignoredBecause: 'native' }
  if (Object.keys(input.customHeaders ?? {}).length > 0) {
    return { ignoredBecause: 'custom-headers' }
  }
  return { proxyUrl: input.proxyUrl }
}
