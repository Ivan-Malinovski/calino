// The stores hydrate and may migrate data at module evaluation time. Acquire
// exclusive ownership BEFORE importing them, not in an effect after mounting.
let acquired = false
async function notice(failed = false): Promise<void> {
  const { initI18nAsync } = await import('./lib/i18n')
  const i18n = await initI18nAsync()
  if (acquired && !failed) return
  const message = document.createElement('main')
  message.setAttribute('role', 'alert')
  message.textContent = i18n.t(failed ? 'errors:toast.storage.error' : 'common:ui.waitingForTab')
  document.getElementById('root')!.replaceChildren(message)
}

async function start(): Promise<void> {
  acquired = true
  document.getElementById('root')!.replaceChildren()
  await import('./foreground')
}

// Plain HTTP origins have IndexedDB but no Web Locks. An upgrade cannot
// succeed until the previous connection closes. Only the actual upgrader
// owns the lock: two contenders can request the same next version.
let owner: IDBDatabase | undefined
function acquireDatabaseLock(version?: number): void {
  const request = indexedDB.open('calino-writer', version)
  let upgraded = false
  request.onupgradeneeded = () => {
    upgraded = true
  }
  request.onblocked = () => void notice()
  request.onerror = () => {
    if (request.error?.name === 'VersionError') acquireDatabaseLock()
    else void notice(true)
  }
  request.onsuccess = () => {
    const db = request.result
    if (!upgraded) {
      db.close()
      acquireDatabaseLock(db.version + 1)
      return
    }
    owner = db
    owner.onclose = () => location.reload()
    void start()
  }
}

// Never resume a pre-navigation snapshot if the browser cached this page.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload()
})
if (navigator.locks) {
  const waiting = setTimeout(() => void notice(), 250)
  void navigator.locks
    .request('calino-writer', async () => {
      clearTimeout(waiting)
      await start()
      // The browser releases the lock on document destruction, even on a crash.
      await new Promise<void>(() => {})
    })
    .catch((error: unknown) => {
      clearTimeout(waiting)
      console.error('Unable to start Calino', error)
      void notice(true)
    })
} else {
  try {
    acquireDatabaseLock()
  } catch {
    void notice(true)
  }
}
