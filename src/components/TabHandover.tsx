import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useTabWriter } from '@/hooks/useTabWriter'
import { dismissTabPrompt, requestEditing, subscribeTab, tabPrompt } from '@/lib/tabSession'
import { tabSignal } from '@/lib/tabSignal'
import styles from './TabHandover.module.css'

// Some routes consist entirely of editors, including account setup.
export function EditingRoute({ children }: { children: ReactNode }) {
  const writer = useTabWriter()
  const navigate = useNavigate()
  useEffect(() => {
    if (writer) return
    let cancelled = false
    void requestEditing().then((ok) => {
      if (!ok && !cancelled) navigate('/', { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [writer, navigate])
  return writer ? children : null
}

export function TabHandover() {
  const prompt = useSyncExternalStore(subscribeTab, tabPrompt)
  const { t } = useTranslation('common')
  const dialog = useRef<HTMLDialogElement>(null)
  const point = useRef<{ x: number; y: number } | undefined>(undefined)
  const [marked, setMarked] = useState(false)

  useEffect(() => {
    const pointer = (e: PointerEvent) => {
      point.current = { x: e.clientX, y: e.clientY }
    }
    const keyboard = () => {
      point.current = undefined
    }
    window.addEventListener('pointerup', pointer, true)
    window.addEventListener('keydown', keyboard, true)
    return () => {
      window.removeEventListener('pointerup', pointer, true)
      window.removeEventListener('keydown', keyboard, true)
    }
  }, [])

  useEffect(() => {
    const node = dialog.current
    if (!node || !prompt) return
    setMarked(false)
    node.showModal()
    const anchor = point.current
    if (anchor) {
      node.style.left =
        Math.max(12, Math.min(anchor.x + 12, innerWidth - node.offsetWidth - 12)) + 'px'
      node.style.top =
        Math.max(12, Math.min(anchor.y + 12, innerHeight - node.offsetHeight - 60)) + 'px'
      node.style.margin = '0'
    }
    const signal = tabSignal()
    if (signal)
      signal.onmessage = ({ data }) => {
        if (data === 'marked') setMarked(true)
      }
    return () => {
      signal?.close()
      node.close()
    }
  }, [prompt])

  if (!prompt) return null
  return (
    <dialog
      ref={dialog}
      className={styles.card}
      data-component="tab-handover"
      aria-labelledby="tab-reason"
      onCancel={dismissTabPrompt}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissTabPrompt()
      }}
    >
      <section>
        <p id="tab-reason">{t(`ui.tabs.${prompt.reason}`)}</p>
        {marked && <p role="status">{t('ui.tabMarked')}</p>}
        <footer>
          {prompt.retry && (
            <button
              className={styles.locate}
              onClick={() => {
                const signal = tabSignal()
                signal?.postMessage('locate')
                signal?.close()
              }}
            >
              {t('ui.locateTab')}
            </button>
          )}
          <div className={styles.actions}>
            <button onClick={dismissTabPrompt}>
              {t(prompt.retry ? 'actions.cancel' : 'actions.close')}
            </button>
            {prompt.retry && (
              <button className={styles.primary} onClick={prompt.retry}>
                {t(prompt.reason === 'draft' ? 'ui.tabs.take' : 'ui.errorBoundary.retry')}
              </button>
            )}
          </div>
        </footer>
      </section>
    </dialog>
  )
}
