import { SKEW, type DavClient } from './dav'
import { issueOf, PushError } from './errors'
import type { Registration } from './store'

export const backoff = (first: number, tries: number) =>
  Date.now() + Math.min(3600000, first * 2 ** Math.min(tries, 10))

// The DAV origin allocates locations, so it is the smallest safe serialization
// domain before a POST returns. Discovery and streams need no mutation lock.
const tails = new Map<string, Promise<void>>()
export function serialize<T>(collection: string, task: () => Promise<T>): Promise<T> {
  const key = new URL(collection).origin
  const result = (tails.get(key) ?? Promise.resolve()).then(task)
  const tail = result.then(
    () => {},
    () => {}
  )
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key)
  })
  return result
}

// A renewal may leave a working lease alongside an outstanding operation.
// Reconstruct both dimensions from the journal, including after a crash.
type PostState = 'idle' | 'posting' | 'uncertain'
const posting = new WeakSet<Registration>()
export function postState(r?: Registration): PostState {
  if (!r || !(r.pending && r.pending > Date.now())) return 'idle'
  return posting.has(r) ? 'posting' : 'uncertain'
}

type AddressState = 'expired' | 'confirmed' | 'retiring' | 'deleting' | 'uncertain'
const sending = new WeakMap<Registration, string>()
export function stateOf(r: Registration, location: string): AddressState {
  if ((r.deleting?.[location] ?? 0) > Date.now())
    return sending.get(r) === location ? 'deleting' : 'uncertain'
  if (!(r.ends[location] > Date.now())) return 'expired'
  return location === r.active ? 'confirmed' : 'retiring'
}

export const live = (r?: Registration) => !!r?.active && stateOf(r, r.active) === 'confirmed'
export const leftovers = (r: Registration) => r.locations.filter((l) => l !== r.active)
export const unresolved = (r: Registration) => r.locations.length > 0 || postState(r) !== 'idle'
export const removals = new WeakMap<Registration, { tries: number; next: number }>()
export const removalFailed = (r: Registration) =>
  removals.has(r) || !!Object.keys(r.deleting ?? {}).length

export function demote(r: Registration): boolean {
  if (!r.active) return false
  r.active = undefined
  removals.delete(r)
  return true
}

function forget(r: Registration, location: string) {
  r.locations = r.locations.filter((l) => l !== location)
  delete r.ends[location]
  delete r.deleting?.[location]
}

// The durable intent doubles as the uncertain state on restart. Only a
// definitive response or proof of non-dispatch may clear it before expiry.
export async function register(
  r: Registration,
  topic: string,
  save: () => Promise<void>,
  post: (requested: number) => ReturnType<DavClient['register']>
) {
  if (postState(r) !== 'idle' || leftovers(r).length) throw new PushError('uncertain')
  posting.add(r)
  const requested = Date.now() + 3600000
  r.pending = requested + SKEW
  const previous = r.topic
  if (!live(r)) r.topic = topic
  try {
    await save()
  } catch (error) {
    posting.delete(r)
    r.pending = undefined
    throw error
  }
  let answer: Awaited<ReturnType<DavClient['register']>>
  try {
    answer = await post(requested)
  } catch (error) {
    if (issueOf(error, 'uncertain') !== 'uncertain') {
      r.pending = undefined
      r.topic = previous
      await save()
    }
    throw error
  } finally {
    posting.delete(r)
  }
  const { location, expires, confirmed } = answer
  r.pending = undefined
  if (!r.locations.includes(location)) r.locations.push(location)
  r.ends[location] = expires
  if (confirmed) {
    r.topic = topic
    r.active = location
    r.renew = Date.now() + (expires - Date.now()) * 0.8
  } else if (r.active === location) demote(r)
  removals.delete(r)
  await save()
  return confirmed
}

export async function removeLeftovers(
  r: Registration,
  dav: DavClient,
  save: () => Promise<void>,
  force = false
): Promise<boolean> {
  if (!leftovers(r).length) return false
  return serialize(r.collection, async () => {
    const failed = removals.get(r)
    const due = force || !failed || failed.next <= Date.now()
    let changed = false
    let attempted = false
    for (const location of leftovers(r)) {
      const state = stateOf(r, location)
      if (state === 'expired') {
        forget(r, location)
        changed = true
        continue
      }
      if (!due || state !== 'retiring' || postState(r) !== 'idle') continue
      // Even if a previous demotion failed, save the whole record before
      // authorizing this exact address. Never retry an unanswered DELETE.
      await save()
      changed = true
      try {
        await dav.remove(r.collection, location, async () => {
          r.deleting ??= {}
          r.deleting[location] = Math.max(r.ends[location] + SKEW, Date.now() + 300000)
          sending.set(r, location)
          await save()
        })
        forget(r, location)
      } catch (error) {
        const issue = issueOf(error, 'uncertain')
        if (issue !== 'uncertain') delete r.deleting?.[location]
        if (issue === 'storage') throw error
        attempted ||= issue !== 'stale'
      } finally {
        sending.delete(r)
      }
    }
    if (!leftovers(r).length) removals.delete(r)
    else if (attempted) {
      const tries = failed?.tries ?? 0
      removals.set(r, { tries: tries + 1, next: backoff(60000, tries) })
    }
    return changed
  })
}
