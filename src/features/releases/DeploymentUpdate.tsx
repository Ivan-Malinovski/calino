import { useEffect, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { usePendingChangeCount } from '@/features/caldav/hooks/usePendingChangeCount'
import { getPendingChangeCount } from '@/features/caldav/sync/accountStorage'
import { useCalDAVSyncStore } from '@/store/caldavSyncStore'
import { useProgressStore } from '@/store/progressStore'
import { useCalendarStore } from '@/store/calendarStore'
import { useContactStore } from '@/store/contactStore'
import { isCacheSaved } from '@/lib/cacheStorage'
import { deployedVersion, isUpgrade } from './deployment'
import styles from './Releases.module.css'

const interval = 15 * 60 * 1000

function editing(): boolean {
  const { isModalOpen, isOverlayOpen, isJournalModalOpen } = useCalendarStore.getState()
  return (
    isModalOpen ||
    isOverlayOpen ||
    isJournalModalOpen ||
    !!document.querySelector(
      '[aria-modal="true"],dialog[open],[data-component="journal-editor"],[contenteditable="true"],input:focus,textarea:focus,select:focus'
    )
  )
}

function busy(): boolean {
  return (
    editing() ||
    useProgressStore.getState().tasks.length > 0 ||
    useCalDAVSyncStore.getState().status === 'syncing' ||
    getPendingChangeCount() > 0 ||
    useContactStore.getState().pendingChanges.length > 0
  )
}

// Only a user action can reload. Recheck after the network round trip and
// after flushing both stores: an editor or save may have opened meanwhile.
function Reload({ recovery }: { recovery: boolean }): JSX.Element {
  const { t } = useTranslation('settings')
  const online = useOnlineStatus()
  const pending = usePendingChangeCount()
  const contacts = useContactStore((s) => s.pendingChanges.length)
  const syncing = useCalDAVSyncStore((s) => s.status === 'syncing')
  const working = useProgressStore((s) => s.tasks.length > 0)
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('')
  const blocked = pending || contacts || syncing || working
  async function reload() {
    setChecking(true)
    try {
      const version = await deployedVersion()
      if (!version) return setMessage('about.unreachable')
      if (!recovery && !isUpgrade(version)) return setMessage('about.unreachable')
      const saved = await Promise.all(['calino-storage', 'calino-contacts'].map(isCacheSaved))
      if (busy() || !saved.every(Boolean)) return setMessage('about.wait')
      if (navigator.onLine) window.location.reload()
    } finally {
      setChecking(false)
    }
  }
  const reason = !online ? 'about.offline' : blocked ? 'about.wait' : message
  return (
    <>
      {reason && <span role="status">{t(reason)}</span>}
      <button
        className={styles.primary}
        disabled={checking || !!blocked || !online}
        onClick={reload}
      >
        {t('about.reload')}
      </button>
    </>
  )
}

// React.lazy caches a failed import. Re-rendering the boundary won't retry it.
export function ChunkRecovery({ onClose }: { onClose?: () => void }): JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <section className={onClose ? styles.update : styles.recovery} role="alert" data-component="chunk-recovery">
      <h2>{t('about.chunk')}</h2>
      <div className={styles.actions}>
        <Reload recovery />
        {onClose && (
          <button aria-label={t('common:actions.close')} onClick={onClose}>
            <X size={15} />
          </button>
        )}
      </div>
    </section>
  )
}

export function DeploymentUpdate(): JSX.Element | null {
  const { t } = useTranslation('settings')
  const [available, setAvailable] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState('')
  const modal = useCalendarStore((s) => s.isModalOpen || s.isOverlayOpen || s.isJournalModalOpen)
  useEffect(() => {
    let alive = true
    let checking = false
    let last = 0
    const check = async (force = false) => {
      if (checking || document.hidden || !navigator.onLine || (!force && Date.now() - last < 60000))
        return
      last = Date.now()
      checking = true
      const version = await deployedVersion()
      checking = false
      if (alive && version) setAvailable(isUpgrade(version) ? version : null)
    }
    const resume = () => void check()
    const force = () => void check(true)
    const timer = window.setInterval(resume, interval)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', force)
    window.addEventListener('vite:preloadError', force)
    void check()
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', force)
      window.removeEventListener('vite:preloadError', force)
    }
  }, [])
  if (!available || available === dismissed || modal) return null
  return (
    <aside className={styles.update} data-component="deployment-update">
      <span role="status">{t('about.update', { version: available })}</span>
      <Reload recovery={false} />
      <button aria-label={t('common:actions.close')} onClick={() => setDismissed(available)}>
        <X size={15} />
      </button>
    </aside>
  )
}
