/**
 * Single writer for one browser origin (#375). A message is only a request.
 * Only the Web Lock grants write access. No store imports here: the role must
 * be known before even the first persisted store is constructed.
 *
 * Credit to SteffeyDev for the cross-tab cache invalidation approach and the
 * suggestion to switch on edit. See SteffeyDev/calino@f659d1d4.
 */
import { markActiveTab } from './tabSignal'

const LOCK = 'calino-writer'
const PROFILE = 'calino-tab-profile'
let profile: string | null = null

// A suspended tab can acquire the lock before it receives a reset message.
// Never rehydrate its old in-memory stores over a newly cleared profile.
function rememberProfile(): void {
  try {
    profile = localStorage.getItem(PROFILE)
    if (!profile && writer) {
      const id = crypto.randomUUID()
      localStorage.setItem(PROFILE, id)
      profile = id
    }
  } catch {
    // Storage can be disabled. Reset messages still reach active tabs.
  }
}

type Blocker = 'draft' | 'busy' | 'saving' | 'failed'
type Reason = Blocker | 'unavailable' | 'changed'
interface Coordinator {
  refresh: (promoting: boolean, entry?: string) => Promise<void>
  blocker: (manual: boolean) => Blocker | undefined
  leave: () => void
}
interface Prompt {
  reason: Reason
  retry?: () => void
  cancel?: () => void
}

let coordinator: Coordinator | undefined
let channel: BroadcastChannel | undefined
// Native apps, headless workers, tests and the IndexedDB fallback already
// serialize access outside this protocol.
let writer = true
let prompt: Prompt | null = null
const listeners = new Set<() => void>()
export function subscribeTab(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function notify(): void {
  for (const listener of listeners) listener()
}
export const isWriter = (): boolean => writer
export const tabPrompt = (): Prompt | null => prompt
export function dismissTabPrompt(): void {
  prompt?.cancel?.()
  prompt = null
  notify()
}
export function eventChanged(): void {
  dismissTabPrompt()
  prompt = { reason: 'changed' }
  notify()
}

let work = 0
export function beginTabWork(): () => void {
  work++
  return () => {
    work--
  }
}
/** Include silent work which does not display a progress indicator. */
export function trackTabWork<T>(task: Promise<T>): Promise<T> {
  return task.finally(beginTabWork())
}

let refresh = Promise.resolve()
let timer: number | undefined
let promoting = false
let release: (() => void) | undefined
let stopMarking: (() => void) | undefined
let owner: string | undefined
let attempt: { id: string; refuse: (reason: Reason) => void } | undefined

const dirty = new Set<string>()
function refreshReader(entry = 'all'): void {
  if (writer || promoting || !coordinator) return
  dirty.add(entry)
  if (timer !== undefined || document.hidden) return
  // Coalesce bursts during sync. Never apply an old read after promotion.
  timer = window.setTimeout(() => {
    timer = undefined
    if (writer || promoting) return
    const changed = dirty.size === 1 ? dirty.values().next().value : undefined
    dirty.clear()
    refresh = refresh
      .then(() => coordinator!.refresh(false, changed))
      .catch(() => {
        prompt ??= { reason: 'failed' }
        notify()
      })
  }, 80)
}

// Only the editing tab has a live CalDAV account. A visible wall display
// can ask it to refresh without taking the lock or sending any account data.
let syncDisplay: (() => void) | undefined
export function onDisplaySync(handler: () => void): () => void {
  syncDisplay = handler
  return () => {
    syncDisplay = undefined
  }
}
export function requestDisplaySync(): void {
  channel?.postMessage({ type: 'display-sync' })
}

export function cacheCommitted(entry: string): void {
  if (writer) channel?.postMessage({ type: 'saved', entry })
}
export function cacheReset(): void {
  if (writer) channel?.postMessage({ type: 'reset' })
}
export function registerTabCoordinator(value: Coordinator): void {
  coordinator = value
  if (writer) announce()
  else refreshReader() // catch commits during initial hydration
}
function announce(): void {
  if (writer && coordinator && owner) channel?.postMessage({ type: 'owner', owner })
}

function yieldTo(id: string, manual: boolean): void {
  if (!writer || !release || !coordinator) return
  const reason = work ? 'saving' : coordinator.blocker(manual)
  if (reason) {
    channel!.postMessage({ type: 'blocked', id, reason })
    return
  }
  // No await between verifying that all writes finished and closing the gate.
  writer = false
  owner = undefined
  stopMarking?.()
  coordinator.leave()
  release()
  release = undefined
  notify()
  refreshReader()
}

/** Called only inside the exclusive Web Lock callback. */
async function promote(): Promise<void> {
  promoting = true
  dirty.clear()
  clearTimeout(timer)
  timer = undefined
  try {
    await refresh
    if (profile && profile !== localStorage.getItem(PROFILE)) {
      location.reload()
      throw new Error('The local profile was reset')
    }
    await coordinator!.refresh(true)
    owner = crypto.randomUUID()
    stopMarking = markActiveTab()
    writer = true
    announce()
    notify()
  } finally {
    promoting = false
  }
}

function holdLock(): Promise<void> {
  return new Promise<void>((resolve) => {
    release = resolve
  })
}

function acquire(manual: boolean): Promise<Reason | undefined> {
  return new Promise((resolve) => {
    const id = crypto.randomUUID()
    const controller = new AbortController()
    const refuse = (reason: Reason) => {
      if (attempt?.id !== id) return
      clearTimeout(deadline)
      attempt = undefined
      controller.abort()
      resolve(reason)
    }
    const deadline = window.setTimeout(() => refuse('unavailable'), 2400)
    attempt = { id, refuse }
    // Queue before asking the current writer to yield. Do not steal a lock:
    // that would let its old owner continue running a sync or a save.
    void navigator.locks
      .request(LOCK, { signal: controller.signal }, async () => {
        clearTimeout(deadline)
        if (attempt?.id !== id) return
        try {
          await promote()
        } catch {
          refuse('failed')
          return
        }
        attempt = undefined
        resolve(undefined)
        return holdLock()
      })
      .catch(() => refuse('unavailable'))
    channel!.postMessage({ type: 'request', id, owner, manual })
  })
}

let asking: Promise<boolean> | undefined
async function ask(): Promise<boolean> {
  let manualOwner: string | undefined
  let retries = 0
  while (!writer) {
    // Consent to pause a draft applies only to the tab that showed the prompt.
    const requestedOwner = owner
    const reason = await acquire(manualOwner !== undefined && manualOwner === requestedOwner)
    if (!reason) return true
    if (reason === 'saving' && retries++ < 8) {
      await new Promise((resolve) => setTimeout(resolve, 125))
      continue
    }
    const retry = await new Promise<boolean>((resolve) => {
      prompt = { reason, retry: () => resolve(true), cancel: () => resolve(false) }
      notify()
    })
    prompt = null
    notify()
    if (!retry) return false
    retries = 0
    manualOwner = reason === 'draft' ? requestedOwner : undefined
  }
  return true
}

export function requestEditing(): Promise<boolean> {
  if (writer) return Promise.resolve(true)
  if (!channel || !coordinator) return Promise.resolve(false)
  asking ??= ask().finally(() => {
    asking = undefined
  })
  return asking
}

/** Preserve synchronous behavior in the editing tab. */
export function deferEdit(action: () => void): boolean {
  if (writer) return false
  if (!asking)
    void requestEditing().then((ok) => {
      if (ok && writer) action()
    })
  return true
}

/** Start the existing waiting UI if an older tab does not speak this protocol. */
export function startBrowserTabs(start: () => Promise<void>, failed: () => void): void {
  const bus = new BroadcastChannel('calino-tabs-v1-' + __APP_VERSION__)
  channel = bus
  writer = false
  let started = false
  let checking = false

  const check = () => {
    if (checking || writer || promoting || attempt || (started && !coordinator)) return
    checking = true
    void navigator.locks
      .request(LOCK, { ifAvailable: true }, async (lock) => {
        checking = false
        if (!lock) {
          if (!started || !owner) bus.postMessage({ type: 'hello' })
          return
        }
        if (attempt || promoting || (started && !coordinator)) return
        if (!started) {
          started = true
          writer = true
          owner = crypto.randomUUID()
          stopMarking = markActiveTab()
          rememberProfile()
          await start()
        } else {
          await promote()
          prompt?.retry?.()
        }
        return holdLock()
      })
      .catch(() => {
        checking = false
        if (!started || writer) {
          writer = false
          stopMarking?.()
          failed()
        } else {
          prompt ??= { reason: 'failed' }
          notify()
        }
      })
  }
  bus.onmessage = ({ data }) => {
    switch (data?.type) {
      case 'hello':
        announce()
        break
      case 'owner':
        if (writer || typeof data.owner !== 'string') break
        owner = data.owner
        if (!started) {
          started = true
          rememberProfile()
          void start().catch(failed)
        } else refreshReader()
        break
      case 'display-sync':
        if (writer) syncDisplay?.()
        break
      case 'saved':
        refreshReader(data.entry)
        break
      case 'reset':
        if (!writer) location.reload()
        break
      case 'request':
        if (data.owner === owner && typeof data.id === 'string')
          yieldTo(data.id, data.manual === true)
        break
      case 'blocked':
        if (attempt && data.id === attempt.id) attempt.refuse(data.reason)
        break
      case 'closing':
        window.setTimeout(check, 100)
        break
    }
  }
  window.addEventListener(
    'pagehide',
    () => {
      if (writer) bus.postMessage({ type: 'closing' })
      stopMarking?.()
      channel = undefined
      bus.close()
    },
    { once: true }
  )
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !writer) {
      refreshReader()
      check()
    }
  })
  // Also cover crashed or discarded documents, which cannot signal pagehide.
  window.setInterval(check, 4000)
  check()
}
