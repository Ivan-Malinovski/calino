import { isWriter, requestEditing } from '@/lib/tabSession'
import type { JSX } from 'react'
import { useEffect, useRef } from 'react'
import { useContextMenuStore } from '@/store/contextMenuStore'
import { useAnimatedClose } from '@/hooks/useAnimatedClose'
import styles from './ContextMenu.module.css'

export interface ContextMenuItem {
  label: string
  onClick: (button: HTMLButtonElement) => void
  icon?: JSX.Element
  danger?: boolean
  /** View filters and exports do not need to interrupt another tab. */
  needsEditing?: boolean
  /** Emitted as `data-component` so tests can target a specific item. */
  dataComponent?: string
}

interface ContextMenuProps {
  x: number
  y: number
  items: ContextMenuItem[]
  onClose: () => void
  menuId: string
  /** Recheck a specific event or task after the writer lock changes hands. */
  beforeEdit?: () => Promise<boolean>
}

export function ContextMenu(props: ContextMenuProps): JSX.Element {
  // A right-click while a menu is open starts that menu's close (on mousedown)
  // and then asks the same mounted instance to open somewhere else. Keyed by
  // where it was asked to open, each request gets a fresh instance, so the old
  // close animation and its pending onClose can't run on the new menu.
  return <ContextMenuInstance key={`${props.menuId}:${props.x}:${props.y}`} {...props} />
}

function ContextMenuInstance({
  x,
  y,
  items,
  onClose,
  menuId,
  beforeEdit = requestEditing,
}: ContextMenuProps): JSX.Element {
  const pending = useRef(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const openMenuId = useContextMenuStore((state) => state.openMenuId)
  // The parent mounts/unmounts this component; animate out before unmounting by
  // routing every dismissal through requestClose (isOpen stays true while mounted).
  const { closing, requestClose } = useAnimatedClose(true, onClose, 100)

  useEffect(() => {
    if (openMenuId && openMenuId !== menuId) {
      requestClose()
    }
  }, [openMenuId, menuId, requestClose])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        requestClose()
      }
    }

    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        requestClose()
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [requestClose])

  useEffect(() => {
    if (menuRef.current) {
      const menu = menuRef.current
      const rect = menu.getBoundingClientRect()
      const viewportW = window.innerWidth
      const viewportH = window.innerHeight

      let adjustedX = x
      let adjustedY = y

      // Flip horizontally if overflowing right edge
      if (x + rect.width > viewportW) {
        adjustedX = x - rect.width
      }
      // Flip vertically if overflowing bottom edge
      if (y + rect.height > viewportH) {
        adjustedY = y - rect.height
      }
      // Clamp to viewport edges
      adjustedX = Math.max(0, adjustedX)
      adjustedY = Math.max(0, adjustedY)

      menu.style.left = `${adjustedX}px`
      menu.style.top = `${adjustedY}px`
    }
  }, [x, y])

  return (
    <div
      ref={menuRef}
      className={`${styles.menu} ${closing ? styles.closing : ''}`}
      style={{ left: x, top: y }}
    >
      {items.map((item, index) => (
        <button
          key={index}
          className={`${styles.item} ${item.danger ? styles.danger : ''}`}
          data-component={item.dataComponent}
          onClick={async (e) => {
            e.stopPropagation()
            if (pending.current) return
            const button = e.currentTarget
            if (item.needsEditing !== false && !isWriter()) {
              pending.current = true
              const granted = await beforeEdit()
              pending.current = false
              if (!button.isConnected) return
              if (!granted || !isWriter()) {
                requestClose()
                return
              }
            }
            item.onClick(button)
            requestClose()
          }}
        >
          {item.icon && <span className={styles.icon}>{item.icon}</span>}
          {item.label}
        </button>
      ))}
    </div>
  )
}
