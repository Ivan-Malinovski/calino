// @vitest-environment node
import { expect, it } from 'vitest'
import { createReceiver, decrypt, encode } from '../encryption'

const decode = (s: string) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

it('decrypts RFC 8291 section 5 and rejects modified authentication material', async () => {
  const body = decode(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
      'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
      'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  )
  const publicKey = decode(
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
  )
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      d: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
      x: encode(publicKey.slice(1, 33)),
      y: encode(publicKey.slice(33)),
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  )
  const receiver = { privateKey, publicKey, auth: decode('BTBZMqHH6r4Tts7J_aSIgg') }
  await expect(decrypt(receiver, body)).resolves.toBe('When I grow up, I want to be a watermelon')
  await expect(decrypt({ ...receiver, auth: new Uint8Array(16) }, body)).rejects.toThrow()
  await expect(decrypt(receiver, body.slice(0, 102))).rejects.toThrow()
  body[100] ^= 1
  await expect(decrypt(receiver, body)).rejects.toThrow()
  body[20] = 0
  await expect(decrypt(receiver, body)).rejects.toThrow('Invalid Web Push record')
})
it('generates independent non-exportable receiver private keys', async () => {
  const a = await createReceiver()
  expect(a.privateKey.extractable).toBe(false)
  expect(a.publicKey).toHaveLength(65)
  expect(a.auth).not.toEqual((await createReceiver()).auth)
})
