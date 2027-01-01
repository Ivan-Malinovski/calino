/**
 * Owns every push session and registration on this device.
 *
 * Only the editing tab runs sessions. Two kinds of ending are kept apart:
 * - Stopping (lock, handover, closing the page) only closes the stream. The
 *   registration is saved and reused, so a restart does not create another one.
 * - Revoking (off, account edit or removal, deselection, reset) also removes
 *   the registration, and only ever with the credentials that created it.
 */
import { hasRejections, isRejected, signInKey } from '@/features/caldav/client/authRejections'
import {
  storedRevision,
  pushCredentialRevision,
  getCredentialById,
} from '@/features/caldav/client/credentials'
import { hasSyncAccess } from '@/features/caldav/hooks/syncAccess'
import { currentAccountSync } from '@/features/caldav/hooks/useCalDAV'
import { getAccountById, getCalendarsByAccountId } from '@/features/caldav/sync/accountStorage'
import type { CalDAVAccount } from '@/features/caldav/types'
import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { isOpenPage } from '../openPage'
import { invoke, isDesktop } from '../tauri'
import { usePushControl, type Unresolved } from './control'
import { davClient, eligible, type Authority, type DavClient, type Intent } from './dav'
import { createReceiver } from './encryption'
import { issueOf, PushError } from './errors'
import { createEndpoint, validOrigin } from './protocol'
import {
  demote,
  leftovers,
  removalFailed,
  removeLeftovers,
  postState,
  stateOf,
  unresolved,
} from './registration'
import { startSession, type Session } from './session'
import {
  deleteRecord,
  loadConfig,
  loadRecords,
  saveConfig,
  saveRecord,
  type PushConfig,
  type PushRecord,
  type Registration,
  type Scope,
} from './store'
import { listen } from './stream'

/** One open connection each. Browsers allow about six per provider. */
export const MAX_ACCOUNTS = 4
export const MAX_COLLECTIONS = 50
const ROTATE_AFTER = 7 * 24 * 3600000
const REVOKE_LIMIT = 20000

export async function available(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return false
  if (!isDesktop) return window.isSecureContext && isOpenPage()
  try {
    return (await invoke!('push_available', {})) === true
  } catch {
    return false
  }
}

let config: PushConfig = { origin: '', accounts: [] }
let records: PushRecord[] = []
let loaded = false
let syncAccount: ((id: string) => Promise<void>) | undefined
const sessions = new Map<string, Session>()
const closing = new Set<Promise<void>>()
const suspended = new Set<string>()

/**
 * Raised by a reset, which does not wait forever for slow requests. What is
 * still running then must call `check` after every wait, before it restores or
 * saves anything. `persist` and cleanup check that their record still exists.
 */
let epoch = 0
let resetting = false
type Check = () => void

let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(task: (check: Check) => Promise<T>): Promise<T> {
  const started = epoch
  const check = () => {
    if (started !== epoch) throw new PushError('stale')
  }
  const result = queue.then(() => {
    check()
    return task(check)
  })
  queue = result.catch(() => {})
  return result
}
const atMost = (task: Promise<unknown>, limit = REVOKE_LIMIT) =>
  Promise.race([task.catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, limit))])

function allowed() {
  const state = useConfigStore.getState()
  return !!syncAccount && hasSyncAccess() && state.configLoaded && !state.runtimeConfigFailed
}

const matches = (account: CalDAVAccount, scope: Scope) =>
  account.credentialId === scope.credentialId &&
  account.username === scope.username &&
  account.serverUrl === scope.serverUrl &&
  (account.proxyUrl || undefined) === scope.proxyUrl

async function scopeOf(account: CalDAVAccount): Promise<Scope | undefined> {
  const revision = await trackTabWork(pushCredentialRevision(account.credentialId))
  if (!revision) return
  const { credentialId, username, serverUrl } = account
  return { credentialId, username, serverUrl, proxyUrl: account.proxyUrl || undefined, revision }
}

/** Changes that wait for the queue. A registration must not run ahead of them. */
let changes: ((config: PushConfig) => PushConfig)[] = []

const collectionsOf = (account: CalDAVAccount) =>
  eligible(account, getCalendarsByAccountId(account.id))
    .map((cal) => cal.url)
    .slice(0, MAX_COLLECTIONS)

/** Counts the times this tab stopped being the one that runs push. */
let tenure = 0

const originOf = (url: string) => new URL(url).origin

// Only anonymous deadlines survive a reset in this page. The durable
// deadlines live on their individual registrations until the database wipe.
const resetHolds = new Map<string, number>()
function heldUntil(collection: string, except?: Registration) {
  const origin = originOf(collection)
  let until = resetHolds.get(origin) ?? 0
  if (until <= Date.now()) resetHolds.delete(origin)
  for (const record of records) {
    for (const r of record.registrations) {
      if (originOf(r.collection) !== origin) continue
      if (r !== except && r.collection === collection) until = Math.max(until, r.pending ?? 0)
      for (const [location, deadline] of Object.entries(r.deleting ?? {})) {
        // A live DELETE already owns the origin queue. Let a replacement
        // queue behind it and check the outcome when it gets its turn.
        // On reset keep even live intents, as their journal will be wiped.
        if (resetting || stateOf(r, location) === 'uncertain') until = Math.max(until, deadline)
      }
    }
  }
  return until
}

/** An address in use by another registration, so the old one is gone already. */
const ownedByOther = (own: Registration, location: string) =>
  records.some((r) =>
    r.registrations.some((other) => other !== own && !r.retired && other.active === location)
  )

/**
 * Decides about every request, from what is stored and selected at that moment.
 * Servers may use an address again, so a DELETE is also judged by who owns it.
 */
function authority(record: PushRecord): Authority {
  const { accountId, scope } = record
  const born = { epoch, tenure }

  const permits = (intent: Intent) => {
    const account = getAccountById(accountId)
    if (!hasSyncAccess() || !account || !matches(account, scope)) return false
    if (
      !allowed() ||
      !loaded ||
      !records.includes(record) ||
      born.epoch !== epoch ||
      born.tenure !== tenure ||
      storedRevision(scope.credentialId) !== scope.revision
    )
      return false
    const { collection } = intent
    const own = record.registrations.find((r) => r.collection === collection)
    if (intent.kind === 'remove') {
      const { location } = intent
      return (
        !!own &&
        own.ends[location] > Date.now() &&
        leftovers(own).includes(location) &&
        !ownedByOther(own, location) &&
        !records.some((r) =>
          r.registrations.some(
            (other) =>
              (originOf(other.collection) === originOf(collection) &&
                postState(other) !== 'idle') ||
              (other !== own && (other.deleting?.[location] ?? 0) > Date.now())
          )
        )
      )
    }

    const planned = changes.reduce((value, change) => change(value), config)
    return (
      !resetting &&
      intent.active() &&
      !record.retired &&
      !suspended.has(accountId) &&
      planned.accounts.includes(accountId) &&
      planned.origin.replace(/\/$/, '') === record.origin &&
      collectionsOf(account).includes(collection) &&
      (intent.kind === 'discover' ||
        (!!own && postState(own) === 'posting' && heldUntil(collection, own) <= Date.now()))
    )
  }
  const authorize = async () => {
    const credential = await getCredentialById(scope.credentialId)
    // An edit could have landed while the password was being decrypted.
    if (
      !credential ||
      credential.username !== scope.username ||
      new URL(credential.serverUrl).origin !== new URL(scope.serverUrl).origin ||
      storedRevision(scope.credentialId) !== scope.revision
    )
      throw new PushError('stale')
    return credential
  }
  return { authorize, permits }
}

function client(record: PushRecord): DavClient {
  const dav = davClient(record.scope, authority(record))
  return {
    ...dav,
    async remove(collection, location, prepare) {
      const own = record.registrations.find((r) => r.collection === collection)
      // Nothing left to remove. What has this address now looks after it.
      if (own && ownedByOther(own, location)) return
      await dav.remove(collection, location, prepare)
    },
  }
}

async function persist(record: PushRecord) {
  if (!loaded || !isWriter() || !records.includes(record)) throw new PushError('stale')
  try {
    await trackTabWork(saveRecord(record))
  } catch (error) {
    if (issueOf(error, 'storage') === 'stale') throw error
    usePushControl.setState({ storageFailed: true })
    throw new PushError('storage')
  }
  if (!records.includes(record)) throw new PushError('stale')
  publish()
}

function publish() {
  const left = new Map<string, Unresolved>()
  const now = Date.now()
  for (const record of records) {
    const session = sessions.get(record.accountId)
    // The record of a stopped session is still in use, just not right now.
    if (!record.retired && !session) continue
    for (const registration of record.registrations) {
      const current = session?.record === record && session.wants(registration.collection)
      let list = registration.locations
      // Every renewal replaces an address. Only a failed removal is worth showing.
      if (current) list = removalFailed(registration) ? leftovers(registration) : []
      const ends = list.map((location) => registration.ends[location]).filter((end) => end > now)
      const pending = (!current && registration.pending) || 0
      if (!ends.length && pending > now) ends.push(pending)
      if (!ends.length) continue
      const entry = left.get(record.accountId) ?? {
        accountId: record.accountId,
        count: 0,
        until: 0,
      }
      entry.count += ends.length
      entry.until = Math.max(entry.until, pending, ...ends)
      left.set(record.accountId, entry)
    }
  }
  usePushControl.setState({ config, unresolved: [...left.values()] })
}

function setStatus(accountId: string, value?: ReturnType<typeof status>) {
  const accounts = { ...status() }
  if (value) Object.assign(accounts, value)
  else delete accounts[accountId]
  usePushControl.setState({ accounts })
}
const status = () => usePushControl.getState().accounts

function close(accountId: string) {
  const session = sessions.get(accountId)
  if (!session) return
  sessions.delete(accountId)
  setStatus(accountId)
  const done = session.stop().catch(() => {})
  closing.add(done)
  void done.then(() => closing.delete(done))
}
function closeAll() {
  for (const accountId of [...sessions.keys()]) close(accountId)
}

/**
 * Earlier builds saved one expiry for all addresses and not which one was in
 * use. Remove them all and register again.
 */
function upgrade(registration: Registration & { expires?: number }): Registration {
  if (registration.ends) return registration
  const { collection, topic, locations, pending, expires = 0 } = registration
  const ends = Object.fromEntries(locations.map((location) => [location, expires]))
  return { collection, topic, locations, ends, renew: 0, pending }
}

async function load(check: Check) {
  if (loaded) return
  // A session that is still stopping may yet record the answer to a request.
  await Promise.all(closing)
  const savedConfig = await loadConfig()
  const savedRecords = await loadRecords()
  check()
  config = savedConfig
  records = savedRecords
  for (const record of records) record.registrations = record.registrations.map(upgrade)
  loaded = true
}

function open(record: PushRecord, collections: string[]) {
  const { accountId } = record
  const active = () => {
    const account = getAccountById(accountId)
    return (
      allowed() &&
      !suspended.has(accountId) &&
      !!account &&
      matches(account, record.scope) &&
      storedRevision(record.scope.credentialId) === record.scope.revision
    )
  }
  const session: Session = startSession({
    record,
    collections,
    listen,
    dav: client(record),
    work: trackTabWork,
    persist: () => persist(record),
    active,
    held: heldUntil,
    registered: () => {
      // A running session looks after its own record.
      if (records.some((r) => r.retired && r.registrations.some((e) => leftovers(e).length)))
        reconcile()
    },
    async sync() {
      if (hasRejections()) {
        const credential = await getCredentialById(record.scope.credentialId)
        if (
          !credential ||
          isRejected(signInKey(record.scope.serverUrl, credential, record.scope.proxyUrl))
        )
          return
      }
      if (
        sessions.get(accountId) === session &&
        active() &&
        collectionsOf(getAccountById(accountId)!).some(session.wants)
      )
        await syncAccount!(accountId)
    },
    inFlight: () => currentAccountSync(accountId),
    status: (value) => setStatus(accountId, { [accountId]: value }),
  })
  sessions.set(accountId, session)
}

/** Like `Promise.all`, but a failure does not leave the rest running unattended. */
async function all<T>(tasks: Promise<T>[]): Promise<T[]> {
  await Promise.allSettled(tasks)
  return Promise.all(tasks)
}

async function cleanup(force = false) {
  await all(
    records.map(async (record) => {
      if (!record.retired) return
      const dav = client(record)
      const save = () => persist(record)
      await trackTabWork(
        (async () => {
          const changed = await all(
            record.registrations.map((entry) => removeLeftovers(entry, dav, save, force))
          )
          // A reset came first. Even a delete would create the database again.
          if (!records.includes(record)) return
          const left = record.registrations.filter(unresolved)
          if (left.length) {
            const same = left.length === record.registrations.length
            record.registrations = left
            if (!same || changed.includes(true)) await persist(record)
            return
          }
          await deleteRecord(record.id)
          records = records.filter((r) => r !== record)
        })()
      )
    })
  )
  publish()
}

/**
 * Nothing in a retired record counts as registered from here on, even if the
 * record is used again: a DELETE can succeed without us ever hearing of it.
 */
async function retire(list: PushRecord[]) {
  for (const record of list) {
    const demoted = record.registrations.filter(demote).length > 0
    if (record.retired && !demoted) continue
    record.retired = true
    await persist(record)
  }
}

/** Brings sessions in line with the accounts, calendars and credentials of now. */
async function update(check: Check) {
  // Not started, or stopped while this was queued. Everything is closed already.
  if (!syncAccount || resetting) return
  const started = tenure
  const current = () => !resetting && started === tenure && allowed()
  if (!isWriter()) {
    // Another tab owns the records now and may change them.
    closeAll()
    loaded = false
    tenure++
    const saved = await loadConfig()
    check()
    usePushControl.setState({ config: saved, unresolved: [] })
    return
  }
  await load(check)
  publish()
  if (!current()) return closeAll()

  const known = config.accounts.filter((id) => suspended.has(id) || getAccountById(id))
  if (known.length !== config.accounts.length) {
    config = { ...config, accounts: known }
    await saveConfig(config)
    check()
  }
  const wanted = new Map<string, { scope: Scope; collections: string[] }>()
  for (const id of config.accounts) {
    const account = getAccountById(id)
    if (!account || suspended.has(id) || wanted.size >= MAX_ACCOUNTS) continue
    if (!validOrigin(config.origin, account.serverUrl, account.proxyUrl)) continue
    const collections = collectionsOf(account)
    const scope = collections.length ? await scopeOf(account) : undefined
    check()
    if (!current()) return
    if (scope) wanted.set(id, { scope, collections })
  }
  const origin = config.origin.replace(/\/$/, '')
  const usable = (record: PushRecord) => {
    const scope = wanted.get(record.accountId)?.scope
    return (
      !!scope &&
      !!record.receiver &&
      record.origin === origin &&
      record.scope.revision === scope.revision &&
      matches({ ...getAccountById(record.accountId)!, ...scope }, record.scope) &&
      // New keys and a new address now and then, but never over an open question.
      (Date.now() - record.created < ROTATE_AFTER ||
        record.registrations.some((r) => (r.pending ?? 0) > Date.now()))
    )
  }

  for (const [id, session] of sessions) {
    if (usable(session.record)) session.update(wanted.get(id)!.collections)
    else close(id)
  }
  await Promise.all(closing)
  check()
  if (!current()) return
  await retire(records.filter((record) => !usable(record)))
  for (const [id, { scope, collections }] of wanted) {
    // Checked again: the waits above may have let an edit or a lock in.
    if (sessions.has(id) || suspended.has(id) || !current()) continue
    let record = records.find((r) => r.accountId === id && usable(r))
    if (!record) {
      record = {
        id: crypto.randomUUID(),
        accountId: id,
        scope,
        origin,
        endpoint: createEndpoint(origin),
        receiver: await createReceiver(),
        created: Date.now(),
        registrations: [],
      }
      check()
      if (!current()) return
      records.push(record)
    }
    record.retired = undefined
    await persist(record)
    await retire(records.filter((r) => r.accountId === id && r !== record))
    check()
    const account = getAccountById(id)
    if (
      current() &&
      !suspended.has(id) &&
      account &&
      matches(account, scope) &&
      storedRevision(scope.credentialId) === scope.revision
    )
      open(record, collections)
  }
  if (current()) await cleanup()
}

let waiting = false
export function reconcile() {
  if (waiting) return
  waiting = true
  void enqueue(async (check) => {
    waiting = false
    await update(check)
  }).catch(() => {})
}

async function revoke(accountId: string) {
  suspended.add(accountId)
  close(accountId)
  // Nothing to remove, so do not wait for another account's requests.
  if (loaded && !records.some((record) => record.accountId === accountId)) return
  await atMost(
    enqueue(async (check) => {
      if (!isWriter()) return
      await load(check)
      await Promise.all(closing)
      check()
      const own = records.filter((record) => record.accountId === accountId)
      if (!own.length) return
      await retire(own)
      await cleanup(true)
    })
  )
}

export function startManager(sync: (id: string) => Promise<void>) {
  syncAccount = sync
  usePushControl.setState({
    handlers: {
      stop() {
        tenure++
        closeAll()
      },
      revoke,
      resume(accountId) {
        suspended.delete(accountId)
        reconcile()
      },
      configure: (change) => {
        changes.push(change)
        const applied = () => {
          changes = changes.filter((c) => c !== change)
        }
        return enqueue(async (check) => {
          if (!isWriter()) return
          await load(check)
          const next = change(config)
          await trackTabWork(saveConfig(next))
          check()
          config = next
          applied()
          await update(check)
        })
          .catch((error) => {
            // The account changed or push was reset meanwhile. Nothing is broken.
            if (issueOf(error, 'storage') === 'stale') return
            usePushControl.setState({ storageFailed: true })
            throw error
          })
          .finally(applied)
      },
      retry: () =>
        enqueue(async (check) => {
          if (!isWriter()) return
          await load(check)
          // A running session owns its record, so let it do its own cleanup.
          await Promise.all([...sessions.values()].map((session) => session.retry()))
          check()
          await cleanup(true)
        }),
      async reset() {
        resetting = true
        const held = config.accounts.filter((id) => !suspended.has(id))
        for (const id of held) suspended.add(id)
        closeAll()
        await atMost(
          enqueue(async (check) => {
            await load(check)
            await Promise.all(closing)
            check()
            await retire(records)
            await cleanup(true)
          })
        )
        // Whatever still runs belongs to the past, and nothing waits for it.
        for (const r of records.flatMap((record) => record.registrations)) {
          const until = heldUntil(r.collection)
          if (until > Date.now()) resetHolds.set(originOf(r.collection), until)
        }
        epoch++
        changes = []
        queue = Promise.resolve()
        waiting = false
        closeAll()
        closing.clear()
        records = []
        config = { origin: '', accounts: [] }
        loaded = true
        resetting = false
        for (const id of held) suspended.delete(id)
        publish()
      },
    },
  })
  reconcile()
  return () => {
    syncAccount = undefined
    loaded = false
    tenure++
    closeAll()
    usePushControl.setState({ handlers: undefined, config: undefined, unresolved: [] })
  }
}

export function wakeAll() {
  for (const session of sessions.values()) session.wake()
  reconcile()
}
