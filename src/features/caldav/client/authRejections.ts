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
 * cannot pause it. The keys contain secrets. They stay in this module's memory,
 * like those of the backend pool, and must never be logged or stored. A reload
 * allows one new attempt.
 */
const counts = new Map<string, number>()
const rejected = new Set<string>()

export function signInKey(
  serverUrl: string,
  credentials: CalDAVCredentials,
  proxyUrl: string | null | undefined
): string {
  return JSON.stringify([serverUrl, proxyUrl ?? null, credentials])
}

export function noteRejection(key: string): void {
  counts.set(key, rejectionCount(key) + 1)
  rejected.add(key)
}

/** Only ever grows, so a sync can tell whether it was refused while it ran. */
export function rejectionCount(key: string): number {
  return counts.get(key) ?? 0
}

export function isRejected(key: string): boolean {
  return rejected.has(key)
}

export function hasRejections(): boolean {
  return rejected.size > 0
}

export function clearRejection(key: string): void {
  rejected.delete(key)
}
