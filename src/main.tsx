import { markActiveTab } from './lib/tabSignal'
import { isDesktop } from './features/desktop/tauri'

// Keep the main window usable during hydration, lock waits and recovery.
// The mini calendar has its own entry point and controls.
if (isDesktop) void import('./features/desktop/titleBarRoot').then((bar) => bar.mountTitleBar())

// The stores hydrate and may migrate data at module evaluation time. Acquire
// exclusive ownership BEFORE importing them, not in an effect after mounting.
let acquired = false
let dismiss: (() => void) | undefined
let sequence = 0
async function notice(failed = false): Promise<void> {
  const request = ++sequence
  const node = document.getElementById('root')!
  try {
    const { prepareNotice } = await import('./tabNoticeRoot')
    const show = await prepareNotice(failed)
    if (request !== sequence || (acquired && !failed)) return
    dismiss?.()
    dismiss = show(node)
  } catch {
    // A replacement deployment or offline tab can lose the lazy UI chunk.
    if (request !== sequence || (acquired && !failed)) return
    dismiss?.()
    dismiss = undefined
    node.textContent = failed
      ? 'Calino could not start. Reload to try again.'
      : 'Calino is open in another tab. Close that tab to continue here.'
    node.style.color = 'CanvasText'
    node.style.background = 'Canvas'
  }
}

async function start(): Promise<void> {
  acquired = true
  sequence++
  dismiss?.()
  dismiss = undefined
  const root = document.getElementById('root')!
  root.replaceChildren()
  root.style.removeProperty('color')
  root.style.removeProperty('background')
  await import('./foreground')
  window.addEventListener('pagehide', markActiveTab(), { once: true })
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
    void start().catch(() => {
      db.onclose = null
      db.close()
      owner = undefined
      void notice(true)
    })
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
