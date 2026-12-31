import { useEffect, useState, type JSX } from 'react'
import i18n from 'i18next'
import { Copy, Minus, Square, X } from 'lucide-react'
import english from '@/locales/en/common.json'
import { invoke } from './tauri'
import styles from './TitleBar.module.css'

const toggleMaximize = () => void invoke?.('plugin:window|toggle_maximize', {})

// Starting a native drag on every mouse press can swallow the second click
// on GTK. Wait for actual movement so the webview can recognize a double-click.
// Only the marked surfaces themselves are handles, never their child controls.
function bindDragRegions(): () => void {
  const isHandle = (event: MouseEvent) =>
    event.button === 0 &&
    event.target instanceof Element &&
    event.target.matches('[data-window-drag]')
  const doubleClick = (event: MouseEvent) => {
    if (isHandle(event)) toggleMaximize()
  }
  let drag: AbortController | undefined
  const start = (down: PointerEvent) => {
    if (!isHandle(down) || !down.isPrimary) return
    drag?.abort()
    const controller = new AbortController()
    drag = controller
    const options = { signal: controller.signal }
    const stop = () => controller.abort()
    const move = (event: PointerEvent) => {
      if (event.pointerId !== down.pointerId) return
      if (!(event.buttons & 1)) return stop()
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 4) return
      stop()
      void invoke?.('plugin:window|start_dragging', {})
    }
    document.addEventListener('pointermove', move, options)
    document.addEventListener('pointerup', stop, options)
    document.addEventListener('pointercancel', stop, options)
    window.addEventListener('blur', stop, options)
  }
  document.addEventListener('dblclick', doubleClick)
  document.addEventListener('pointerdown', start)
  return () => {
    drag?.abort()
    document.removeEventListener('dblclick', doubleClick)
    document.removeEventListener('pointerdown', start)
  }
}

export function TitleBar(): JSX.Element {
  const [maximized, setMaximized] = useState(false)
  const label = (name: keyof typeof english.ui.window) =>
    i18n.isInitialized ? i18n.t(`common:ui.window.${name}`) : english.ui.window[name]

  useEffect(bindDragRegions, [])

  useEffect(() => {
    let request = 0
    const refresh = async () => {
      const current = ++request
      const value = await invoke?.('plugin:window|is_maximized', {})
      if (request === current && typeof value === 'boolean') setMaximized(value)
    }
    // Include changes made by double-clicking the drag area, keyboard
    // shortcuts and the window manager.
    void refresh()
    window.addEventListener('resize', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      request++
      window.removeEventListener('resize', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const sizeLabel = label(maximized ? 'restore' : 'maximize')
  return (
    <div
      className={styles.bar}
      data-component="title-bar"
      data-window-drag
      data-maximized={maximized}
    >
      <span className={styles.brand}>Calino</span>
      <div className={styles.controls} role="group" aria-label={label('controls')}>
        <button
          type="button"
          aria-label={label('minimize')}
          title={label('minimize')}
          onClick={() => void invoke?.('plugin:window|minimize', {})}
        >
          <Minus size={16} strokeWidth={1.5} />
        </button>
        <button type="button" aria-label={sizeLabel} title={sizeLabel} onClick={toggleMaximize}>
          {maximized ? <Copy size={14} strokeWidth={1.75} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className={styles.close}
          aria-label={label('close')}
          title={label('close')}
          onClick={() => void invoke?.('plugin:window|close', {})}
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  )
}
