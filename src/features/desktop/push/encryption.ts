type Bytes = Uint8Array<ArrayBuffer>
export interface Receiver {
  privateKey: CryptoKey
  publicKey: Bytes
  auth: Bytes
}

export function encode(bytes: Bytes): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

export async function createReceiver(): Promise<Receiver> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ])
  return {
    privateKey: keys.privateKey,
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)),
    auth: crypto.getRandomValues(new Uint8Array(16)),
  }
}

const utf8 = new TextEncoder()
async function expand(key: CryptoKey, salt: Bytes, info: Bytes, bits: number) {
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits)
}

// RFC 8291 §§3–4. A Web Push message contains exactly one final record.
export async function decrypt(receiver: Receiver, body: Bytes): Promise<string> {
  if (
    body.length < 103 ||
    body.length > 4096 ||
    body[20] !== 65 ||
    body[21] !== 4 ||
    new DataView(body.buffer, body.byteOffset).getUint32(16) <= body.length - 86 ||
    receiver.auth.length !== 16
  )
    throw new Error('Invalid Web Push record')
  const sender = body.subarray(21, 86)
  const peer = await crypto.subtle.importKey(
    'raw',
    sender,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peer },
    receiver.privateKey,
    256
  )
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const info = new Uint8Array([...utf8.encode('WebPush: info\0'), ...receiver.publicKey, ...sender])
  const ikm = await crypto.subtle.importKey(
    'raw',
    await expand(base, receiver.auth, info, 256),
    'HKDF',
    false,
    ['deriveBits']
  )
  const salt = body.subarray(0, 16)
  const key = await crypto.subtle.importKey(
    'raw',
    await expand(ikm, salt, utf8.encode('Content-Encoding: aes128gcm\0'), 128),
    'AES-GCM',
    false,
    ['decrypt']
  )
  const iv = await expand(ikm, salt, utf8.encode('Content-Encoding: nonce\0'), 96)
  const plain = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body.subarray(86))
  )
  let end = plain.length - 1
  while (plain[end] === 0) end--
  if (plain[end] !== 2) throw new Error('Invalid Web Push padding')
  return new TextDecoder('utf-8', { fatal: true }).decode(plain.subarray(0, end))
}
