/**
 * Owns every push session and registration on this device.
 *
 * Only the editing tab runs sessions. Two kinds of ending are kept apart:
 * - Stopping (lock, handover, closing the page) only closes the stream. The
 *   registration is saved and reused, so a restart does not create another one.
 * - Revoking (off, account edit or removal, deselection, reset) also removes
 *   the registration, and only ever with the credentials that created it.
 */
import { credentialRevision, getCredentialById } from '@/features/caldav/client/credentials'
import { hasSyncAccess } from '@/features/caldav/hooks/syncAccess'
import { currentAccountSync } from '@/features/caldav/hooks/useCalDAV'
import { getAccountById, getCalendarsByAccountId } from '@/features/caldav/sync/accountStorage'
import type { CalDAVAccount } from '@/features/caldav/types'
import { isWriter, trackTabWork } from '@/lib/tabSession'
import { useConfigStore } from '@/store/configStore'
import { isOpenPage } from '../openPage'
import { invoke, isDesktop } from '../tauri'
import { usePushControl, type Unresolved } from './control'
import { davClient, eligible } from './dav'
import { createReceiver } from './encryption'
import { issueOf, PushError } from './errors'
import { createEndpoint, validOrigin } from './protocol'
import {
  demote,
  leftovers,
  removalFailed,
  removeLeftovers,
  startSession,
  unresolved,
  type Session,
} from './session'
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
const atMost = (task: Promise<unknown>) =>
  Promise.race([
    task.catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, REVOKE_LIMIT)),
  ])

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
  const revision = await credentialRevision(account.credentialId)
  if (!revision) return
  const { credentialId, username, serverUrl } = account
  return { credentialId, username, serverUrl, proxyUrl: account.proxyUrl || undefined, revision }
}

function client(record: PushRecord) {
  const { accountId, scope } = record
  const valid = () => {
    const account = getAccountById(accountId)
    return hasSyncAccess() && !!account && matches(account, scope)
  }
  const authorize = async () => {
    if ((await credentialRevision(scope.credentialId)) !== scope.revision)
      throw new PushError('stale')
    const credential = await getCredentialById(scope.credentialId)
    // An edit could have landed while the password was being decrypted.
    if (
      !credential ||
      credential.username !== scope.username ||
      new URL(credential.serverUrl).origin !== new URL(scope.serverUrl).origin ||
      (await credentialRevision(scope.credentialId)) !== scope.revision
    )
      throw new PushError('stale')
    return credential
  }
  return davClient(scope, authorize, valid, () => records.includes(record))
}

async function persist(record: PushRecord) {
  if (!isWriter() || !records.includes(record)) throw new PushError('stale')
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
  const session: Session = startSession({
    record,
    collections,
    listen,
    dav: client(record),
    work: trackTabWork,
    persist: () => persist(record),
    active: () => {
      const account = getAccountById(accountId)
      return allowed() && !suspended.has(accountId) && !!account && matches(account, record.scope)
    },
    sync: () => syncAccount!(accountId),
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
  if (!syncAccount) return
  if (!isWriter()) {
    // Another tab owns the records now and may change them.
    closeAll()
    loaded = false
    const saved = await loadConfig()
    check()
    usePushControl.setState({ config: saved, unresolved: [] })
    return
  }
  await load(check)
  publish()
  if (!allowed()) return closeAll()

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
    const collections = eligible(account, getCalendarsByAccountId(id)).map((cal) => cal.url)
    const scope = collections.length ? await scopeOf(account) : undefined
    check()
    if (scope) wanted.set(id, { scope, collections: collections.slice(0, MAX_COLLECTIONS) })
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
  await retire(records.filter((record) => !usable(record)))
  for (const [id, { scope, collections }] of wanted) {
    // Checked again: the waits above may have let an edit or a lock in.
    if (sessions.has(id) || suspended.has(id) || !allowed()) continue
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
      records.push(record)
    }
    record.retired = undefined
    await persist(record)
    await retire(records.filter((r) => r.accountId === id && r !== record))
    check()
    if (allowed() && !suspended.has(id)) open(record, collections)
  }
  await cleanup()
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
      stop: closeAll,
      revoke,
      resume(accountId) {
        suspended.delete(accountId)
        reconcile()
      },
      configure: (change) =>
        enqueue(async (check) => {
          if (!isWriter()) return
          await load(check)
          const next = change(config)
          await trackTabWork(saveConfig(next))
          check()
          config = next
          await update(check)
        }).catch((error) => {
          // The account changed or push was reset meanwhile. Nothing is broken.
          if (issueOf(error, 'storage') === 'stale') return
          usePushControl.setState({ storageFailed: true })
          throw error
        }),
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
        epoch++
        queue = Promise.resolve()
        waiting = false
        closeAll()
        closing.clear()
        records = []
        config = { origin: '', accounts: [] }
        loaded = true
        for (const id of held) suspended.delete(id)
        publish()
      },
    },
  })
  reconcile()
  return () => {
    syncAccount = undefined
    loaded = false
    closeAll()
    usePushControl.setState({ handlers: undefined, config: undefined, unresolved: [] })
  }
}

export function wakeAll() {
  for (const session of sessions.values()) session.wake()
  reconcile()
}
