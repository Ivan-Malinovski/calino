import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { CalDAVCredentials } from '../types'

/**
 * Sign-ins that a server answered with a real HTTP 401.
 *
 * Counted where responses arrive, because callers above swallow some failures
 * and tsdav drops or rewrites the status of others. Automatic syncs leave a
 * rejected sign-in alone until a manual sync succeeds with it. The per-account
 * pause follows Tianming Zhuang's work (tmzhuang, #384).
 *
 * Keyed by everything that shapes the connection, so a changed password is a
 * different sign-in: it is eligible at once, and a late 401 for the old one
 * cannot pause it. Nothing is stored. A reload allows one new attempt.
 */
const rejections = new Map<string, number>()

/** Keys of edited or removed accounts are never cleared, so drop the oldest. */
export const MAX_REJECTIONS = 200

// One sequence for all sign-ins. A sign-in that is cleared and refused again
// still gets a higher number than any sync saw before.
let sequence = 0

// Random per page load, so a key says nothing about the secrets behind it and
// cannot be checked against guesses. noble rather than crypto.subtle, which is
// missing when Calino is opened over plain HTTP.
const sessionSecret = crypto.getRandomValues(new Uint8Array(32))

/** Opaque identity of a connection: equal input gives an equal key. */
export function signInKey(
  serverUrl: string,
  credentials: CalDAVCredentials,
  proxyUrl: string | null | undefined
): string {
  const connection = JSON.stringify([serverUrl, proxyUrl ?? null, credentials])
  return bytesToHex(hmac(sha256, sessionSecret, utf8ToBytes(connection)))
}

export function noteRejection(key: string): void {
  // Insert again, so the map stays ordered from oldest to latest refusal.
  rejections.delete(key)
  rejections.set(key, ++sequence)
  if (rejections.size > MAX_REJECTIONS) {
    // Forgetting one costs its account a single extra attempt.
    const [oldest] = rejections.keys()
    rejections.delete(oldest)
  }
}

/**
 * Sequence number of the latest refusal, or 0. It rises with each refusal, so
 * a sync can tell whether it was refused while it ran.
 */
export function rejectionCount(key: string): number {
  return rejections.get(key) ?? 0
}

export function isRejected(key: string): boolean {
  return rejections.has(key)
}

export function hasRejections(): boolean {
  return rejections.size > 0
}

export function clearRejection(key: string): void {
  rejections.delete(key)
}
