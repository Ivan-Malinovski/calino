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
import { PushError } from './errors'
import { createEndpoint, validOrigin } from './protocol'
import { dropLocations, startSession, unresolved, type Session } from './session'
import {
  deleteRecord,
  loadConfig,
  loadRecords,
  saveConfig,
  saveRecord,
  type PushConfig,
  type PushRecord,
  type Scope,
} from './store'
import { listen } from './stream'

/** One open connection each. Browsers allow about six per provider. */
export const MAX_ACCOUNTS = 4
export const MAX_COLLECTIONS = 50
const ROTATE_AFTER = 7 * 24 * 3600000
const CLEANUP_RETRY = 60000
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
const attempted = new Map<string, number>()

let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task)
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

function client({ accountId, scope }: PushRecord) {
  return davClient(scope, async () => {
    const valid = () => {
      const account = getAccountById(accountId)
      return hasSyncAccess() && !!account && matches(account, scope)
    }
    if (!valid() || (await credentialRevision(scope.credentialId)) !== scope.revision)
      throw new PushError('stale')
    const credential = await getCredentialById(scope.credentialId)
    // An edit could have landed while the password was being decrypted.
    if (
      !credential ||
      credential.username !== scope.username ||
      new URL(credential.serverUrl).origin !== new URL(scope.serverUrl).origin ||
      (await credentialRevision(scope.credentialId)) !== scope.revision ||
      !valid()
    )
      throw new PushError('stale')
    return credential
  })
}

async function persist(record: PushRecord) {
  if (!isWriter()) throw new PushError('stale')
  try {
    await trackTabWork(saveRecord(record))
  } catch {
    usePushControl.setState({ storageFailed: true })
    throw new PushError('storage')
  }
  publish()
}

function publish() {
  const left = new Map<string, Unresolved>()
  for (const record of records) {
    const session = sessions.get(record.accountId)
    for (const registration of record.registrations) {
      const current = session?.record === record && session.wants(registration.collection)
      // The record of a stopped session is still in use, just not right now.
      if (current || !unresolved(registration) || (!record.retired && !session)) continue
      const entry = left.get(record.accountId) ?? {
        accountId: record.accountId,
        count: 0,
        until: 0,
      }
      entry.count += Math.max(1, registration.locations.length)
      entry.until = Math.max(entry.until, registration.expires, registration.pending ?? 0)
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

async function load() {
  if (loaded) return
  // A session that is still stopping may yet record the answer to a request.
  await Promise.all(closing)
  config = await loadConfig()
  records = await loadRecords()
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

async function cleanup(force = false) {
  const now = Date.now()
  await Promise.all(
    records.map(async (record) => {
      if (!record.retired) return
      if (!force && now - (attempted.get(record.id) ?? 0) < CLEANUP_RETRY) return
      attempted.set(record.id, now)
      const dav = client(record)
      await trackTabWork(
        (async () => {
          await Promise.all(record.registrations.map((entry) => dropLocations(entry, dav)))
          record.registrations = record.registrations.filter(unresolved)
          if (record.registrations.length) return persist(record)
          await deleteRecord(record.id)
          records = records.filter((r) => r !== record)
          attempted.delete(record.id)
        })()
      )
    })
  )
  publish()
}

async function retire(list: PushRecord[]) {
  for (const record of list) {
    if (record.retired) continue
    record.retired = true
    await persist(record)
  }
}

/** Brings sessions in line with the accounts, calendars and credentials of now. */
async function update() {
  // Not started, or stopped while this was queued. Everything is closed already.
  if (!syncAccount) return
  if (!isWriter()) {
    // Another tab owns the records now and may change them.
    closeAll()
    loaded = false
    usePushControl.setState({ config: await loadConfig(), unresolved: [] })
    return
  }
  await load()
  publish()
  if (!allowed()) return closeAll()

  const known = config.accounts.filter((id) => suspended.has(id) || getAccountById(id))
  if (known.length !== config.accounts.length) {
    config = { ...config, accounts: known }
    await saveConfig(config)
  }
  const wanted = new Map<string, { scope: Scope; collections: string[] }>()
  for (const id of config.accounts) {
    const account = getAccountById(id)
    if (!account || suspended.has(id) || wanted.size >= MAX_ACCOUNTS) continue
    if (!validOrigin(config.origin, account.serverUrl, account.proxyUrl)) continue
    const collections = eligible(account, getCalendarsByAccountId(id)).map((cal) => cal.url)
    const scope = collections.length ? await scopeOf(account) : undefined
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
      records.push(record)
    }
    record.retired = undefined
    await persist(record)
    await retire(records.filter((r) => r.accountId === id && r !== record))
    if (allowed() && !suspended.has(id)) open(record, collections)
  }
  await cleanup()
}

let waiting = false
export function reconcile() {
  if (waiting) return
  waiting = true
  void enqueue(async () => {
    waiting = false
    await update()
  }).catch(() => {})
}

async function revoke(accountId: string) {
  suspended.add(accountId)
  close(accountId)
  // Nothing to remove, so do not wait for another account's requests.
  if (loaded && !records.some((record) => record.accountId === accountId)) return
  await atMost(
    enqueue(async () => {
      if (!isWriter()) return
      await load()
      await Promise.all(closing)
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
        enqueue(async () => {
          if (!isWriter()) return
          await load()
          const next = change(config)
          await trackTabWork(saveConfig(next))
          config = next
          await update()
        }).catch((error) => {
          usePushControl.setState({ storageFailed: true })
          throw error
        }),
      retry: () => enqueue(() => cleanup(true)),
      async reset() {
        const held = config.accounts.filter((id) => !suspended.has(id))
        for (const id of held) suspended.add(id)
        closeAll()
        await atMost(
          enqueue(async () => {
            await load()
            await Promise.all(closing)
            await retire(records)
            await cleanup(true)
          })
        )
        records = []
        config = { origin: '', accounts: [] }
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
