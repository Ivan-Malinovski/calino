import { useContext, useEffect, useRef, useState, type ReactNode, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Shuffle, Clock, Ellipsis, Eye, EyeOff, SlidersHorizontal } from 'lucide-react'
import { ContextMenu, type ContextMenuItem } from '@/components/common/ContextMenu'
import { hapticIfEnabled } from '@/lib/haptics'
import { showToast } from '@/lib/toast'
import { useSettingsStore } from '@/store/settingsStore'
import {
  OpenTodayOptions,
  parts,
  type Card,
  type TodaySection,
  useSectionLabel,
  setSectionVisible,
} from '../hooks/useTodaySections'
import { useContextMenuStore } from '@/store/contextMenuStore'
import styles from './TodayView.module.css'

interface Props {
  card: Card
  children: ReactNode
  phase?: string
  shuffle?: () => void
}

export function TodayCard({ card, children, phase, shuffle }: Props): JSX.Element {
  const { t } = useTranslation(['calendar', 'settings'])
  const label = useSectionLabel()
  const navigate = useNavigate()
  const hidden = useSettingsStore((s) => s.todayHiddenSections)
  const [menu, setMenu] = useState<{ x: number; y: number; request: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const origin = useRef({ x: 0, y: 0 })
  const held = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const customize = useContext(OpenTodayOptions)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = `today-${card}`
  function showMenu(position: { x: number; y: number }) {
    useContextMenuStore.getState().openMenu(menuId)
    // A repeat press at the same coordinates must not inherit the previous close animation.
    setMenu((prev) => ({ ...position, request: (prev?.request ?? 0) + 1 }))
  }
  function cancel() {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  const menuOpen = !!menu
  useEffect(() => cancel, [])
  useEffect(() => {
    if (!menuOpen) return
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })
    // An earlier scroll event can still be queued when the menu opens.
    // Only dismiss when the view actually moves after opening.
    const view = trigger.current?.closest('[data-component="today-view"]')
    const top = view?.scrollTop
    const close = () => {
      if (view?.scrollTop !== top) setMenu(null)
    }
    view?.addEventListener('scroll', close)
    return () => {
      view?.removeEventListener('scroll', close)
      const store = useContextMenuStore.getState()
      if (store.openMenuId === menuId) store.closeMenu()
    }
  }, [menuOpen, menuId])
  function toggle(key: TodaySection): ContextMenuItem {
    const show = hidden.includes(key)
    return {
      label: t(show ? 'today.show' : 'today.hide', { section: label(key) }),
      icon: show ? <Eye size={16} /> : <EyeOff size={16} />,
      onClick: () => {
        setSectionVisible(key, show)
        if (!show)
          showToast(t('today.hidden', { section: label(key) }), {
            onUndo: () => setSectionVisible(key, true),
            duration: 6000,
          })
      },
    }
  }
  const items: ContextMenuItem[] = [toggle(card), ...parts[card].map(toggle)]
  if (shuffle)
    items.unshift({ label: t('today.shuffle'), icon: <Shuffle size={16} />, onClick: shuffle })
  if (card === 'schedule' || card === 'tasks')
    items.push({
      label: t('settings:calendar.schedulingHours.label'),
      icon: <Clock size={16} />,
      onClick: () => navigate('/settings?tab=calendar#scheduling-hours'),
    })
  const customizeItem = {
    label: t('today.customize'),
    icon: <SlidersHorizontal size={16} />,
    onClick: () => {
      trigger.current?.focus({ preventScroll: true })
      customize()
    },
  }
  return (
    <>
      <section
        data-today-card={card}
        data-phase={phase}
        className={
          card === 'banner'
            ? styles.hero
            : `${styles.card} ${card === 'tomorrow' ? styles.tomorrow : ''}`
        }
        onContextMenu={(e) => {
          e.preventDefault()
          cancel()
          showMenu({ x: e.clientX, y: e.clientY })
        }}
        onPointerDown={(e) => {
          cancel()
          held.current = false
          if (e.pointerType === 'mouse' || !e.isPrimary || e.button !== 0) return
          origin.current = { x: e.clientX, y: e.clientY }
          timer.current = setTimeout(() => {
            held.current = true
            hapticIfEnabled('light')
            showMenu(origin.current)
          }, 500)
        }}
        onPointerMove={(e) => {
          if (
            timer.current &&
            Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10
          )
            cancel()
        }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onPointerLeave={cancel}
        onClickCapture={(e) => {
          if (held.current && e.detail > 0) {
            e.preventDefault()
            e.stopPropagation()
            held.current = false
          }
        }}
      >
        {children}
        <button
          ref={trigger}
          className={styles.cardOptions}
          type="button"
          aria-label={t('today.options', { section: label(card) })}
          aria-expanded={!!menu}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            if (menu) setMenu(null)
            else showMenu({ x: rect.right, y: rect.bottom })
          }}
        >
          <Ellipsis size={18} />
        </button>
      </section>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            onKeyDown={(e) => {
              if (e.key === 'Escape') trigger.current?.focus({ preventScroll: true })
            }}
          >
            <ContextMenu
              key={menu.request}
              x={menu.x}
              y={menu.y}
              menuId={menuId}
              items={[...items, customizeItem]}
              onClose={() => setMenu(null)}
            />
          </div>,
          document.body
        )}
    </>
  )
}
