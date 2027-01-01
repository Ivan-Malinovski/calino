export const ns = 'https://bitfire.at/webdav-push'
export const props = `<multistatus xmlns="DAV:" xmlns:p="${ns}"><response>
<href>/dav/work/</href><propstat><prop>
<p:topic>events</p:topic><p:transports><p:web-push/></p:transports>
<p:supported-triggers><p:content-update><depth>1</depth></p:content-update></p:supported-triggers>
</prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`
// A synthetic RustiCal sender using Node's synchronous crypto API independently
// of the WebCrypto receiver. Only read the public registration wire format.
export function encrypt(xml: string, registration: string) {
  const { createECDH, hkdfSync, randomBytes, createCipheriv } =
    globalThis.process.getBuiltinModule('node:crypto')
  const { Buffer } = globalThis.process.getBuiltinModule('node:buffer')
  const doc = new DOMParser().parseFromString(registration, 'application/xml')
  const read = (name: string) =>
    Buffer.from(doc.getElementsByTagNameNS(ns, name)[0].textContent!, 'base64url')
  const peer = read('subscription-public-key')
  const sender = createECDH('prime256v1')
  const pub = sender.generateKeys()
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), peer, pub])
  const ikm = hkdfSync('sha256', sender.computeSecret(peer), read('auth-secret'), info, 32)
  const salt = randomBytes(16)
  const key = hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16)
  const iv = hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12)
  const cipher = createCipheriv('aes-128-gcm', Buffer.from(key), Buffer.from(iv))
  return Buffer.concat([
    salt,
    Buffer.from([0, 0, 16, 0, 65]),
    pub,
    cipher.update(xml + '\x02\0\0'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64')
}
