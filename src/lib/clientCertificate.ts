import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * The TLS client certificate Calino presents to servers behind mutual TLS
 * (for example a reverse proxy or Cloudflare with mTLS enforced). Android only:
 * the certificate lives in the system KeyChain and is applied natively to every
 * request path — see `android/.../ClientCertificate.java`. Browsers handle
 * client certificates themselves, so there is nothing to configure on web.
 */
interface ClientCertificatePlugin {
  get(): Promise<{ alias: string | null }>
  choose(): Promise<{ alias: string | null }>
  clear(): Promise<{ alias: string | null }>
}

const ClientCertificate = registerPlugin<ClientCertificatePlugin>('ClientCertificate')

export function isClientCertificateSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export async function getClientCertificateAlias(): Promise<string | null> {
  const { alias } = await ClientCertificate.get()
  return alias ?? null
}

/** Opens the system certificate picker; resolves to the alias now in use. */
export async function chooseClientCertificate(): Promise<string | null> {
  const { alias } = await ClientCertificate.choose()
  return alias ?? null
}

export async function clearClientCertificate(): Promise<void> {
  await ClientCertificate.clear()
}
