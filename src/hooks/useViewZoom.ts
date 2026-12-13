import { useEffect, useLayoutEffect, useRef, useState } from 'react'

interface UseViewZoomOptions {
  /** Smallest allowed scale. Defaults to 1: views never zoom out past their base. */
  min?: number
  /** Largest allowed scale. */
  max?: number
  /** Scale added per ctrl+wheel notch. */
  step?: number
  /** Gate the listeners. */
  enabled?: boolean
}

/** The Safari-only gesture event; WebKit sends these instead of `wheel`. */
interface WebKitGestureEvent extends Event {
  scale: number
}

/**
 * Two-finger trackpad zoom for the element under `ref`, returning the scale to
 * apply. Browsers report a trackpad pinch in two different ways:
 *
 * - Chrome, Edge and Firefox synthesize `wheel` with `ctrlKey` set — the same
 *   event a real ctrl+scroll produces.
 * - Safari sends `gesturestart`/`gesturechange` (WebKit's GestureEvent) and no
 *   wheel at all. `gesturechange.scale` is absolute relative to where the
 *   gesture started, so the base scale is captured on `gesturestart`.
 *
 * Handling only the wheel therefore left pinch doing nothing in Safari (it
 * fell through to Safari's page zoom), and handling the wheel also covers
 * ctrl+scroll on every desktop browser.
 *
 * Touch devices are deliberately left alone: their pinch means page zoom, so
 * the gesture listeners are only bound where WebKit trackpad gestures exist
 * (macOS reports no touch points).
 */
export function useViewZoom(
  ref: React.RefObject<HTMLElement | null>,
  { min = 1, max = 1.5, step = 0.1, enabled = true }: UseViewZoomOptions = {}
): number {
  const [scale, setScale] = useState(1)
  // Latest scale for gesture math, so the gesture listeners never need
  // rebinding (which would drop an in-flight pinch).
  const scaleRef = useRef(scale)
  useLayoutEffect(() => {
    scaleRef.current = scale
  }, [scale])

  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return

    const handleWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      // Stops the browser's own page zoom; pinch is the view's zoom here.
      e.preventDefault()
      setScale((s) => Math.min(max, Math.max(min, s + (e.deltaY < 0 ? step : -step))))
    }

    el.addEventListener('wheel', handleWheel, { passive: false })

    // Phones and tablets fire these for a touchscreen pinch, where the native
    // behaviour (page zoom) is what the user expects.
    if (navigator.maxTouchPoints > 0) {
      return () => {
        el.removeEventListener('wheel', handleWheel)
      }
    }

    let gestureStartScale = scaleRef.current

    const handleGestureStart = (e: Event): void => {
      e.preventDefault()
      gestureStartScale = scaleRef.current
    }

    const handleGestureChange = (e: Event): void => {
      e.preventDefault()
      setScale(
        Math.min(max, Math.max(min, gestureStartScale * (e as WebKitGestureEvent).scale))
      )
    }

    el.addEventListener('gesturestart', handleGestureStart, { passive: false })
    el.addEventListener('gesturechange', handleGestureChange, { passive: false })

    return () => {
      el.removeEventListener('wheel', handleWheel)
      el.removeEventListener('gesturestart', handleGestureStart)
      el.removeEventListener('gesturechange', handleGestureChange)
    }
    // Callbacks read scale through refs/functional updates, so the listeners
    // stay bound across the re-renders scaling itself causes.
  }, [ref, enabled, min, max, step])

  return scale
}
