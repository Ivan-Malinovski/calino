import { CircleQuestionMark } from 'lucide-react'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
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

type TabReason = NonNullable<ReturnType<typeof tabPrompt>>['reason'] | 'paused' | 'stale'

function TabMessage({
  reason,
  id,
  children,
}: {
  reason: TabReason
  id?: string
  children?: ReactNode
}) {
  const { t } = useTranslation('common')
  const [expanded, setExpanded] = useState(false)
  const helpId = useId()
  const changed = reason === 'stale' || reason === 'changed'
  return (
    <div className={styles.message}>
      <button
        type="button"
        className={styles.help}
        aria-label={t('ui.tabs.help')}
        title={t('ui.tabs.help')}
        aria-expanded={expanded}
        aria-controls={helpId}
        onClick={() => setExpanded(!expanded)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !expanded) return
          event.preventDefault()
          event.stopPropagation()
          setExpanded(false)
        }}
      >
        <CircleQuestionMark size={16} aria-hidden="true" />
      </button>
      <p id={id}>{t(`ui.tabs.${reason}`)}</p>
      {children}
      <p id={helpId} hidden={!expanded} className={styles.explanation}>
        {t(changed ? 'ui.tabs.changedHelp' : 'ui.tabs.editHelp')}
        {reason === 'draft' && ' ' + t('ui.tabs.draftHelp')}
        {reason === 'paused' && ' ' + t('ui.tabs.pausedHelp')}
      </p>
    </div>
  )
}

export function TabDraft({ stale }: { stale: boolean }) {
  const { t } = useTranslation('common')
  return (
    <div className={styles.draft} data-component="tab-draft" role="status">
      <TabMessage reason={stale ? 'stale' : 'paused'}>
        {!stale && (
          <button className={styles.resume} type="button" onClick={() => void requestEditing()}>
            {t('ui.tabs.resume')}
          </button>
        )}
      </TabMessage>
    </div>
  )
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
    // Keep the actions in reach when help expands near the edge of the window.
    const place = () => {
      if (!anchor) return
      node.style.left =
        Math.max(12, Math.min(anchor.x + 12, innerWidth - node.offsetWidth - 12)) + 'px'
      node.style.top =
        Math.max(12, Math.min(anchor.y + 12, innerHeight - node.offsetHeight - 12)) + 'px'
      node.style.margin = '0'
    }
    const observer = new ResizeObserver(place)
    if (anchor) {
      place()
      observer.observe(node)
      window.addEventListener('resize', place)
    }
    const signal = tabSignal()
    if (signal)
      signal.onmessage = ({ data }) => {
        if (data === 'marked') setMarked(true)
      }
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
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
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissTabPrompt()
      }}
    >
      <section>
        <TabMessage key={prompt.reason} reason={prompt.reason} id="tab-reason" />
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
