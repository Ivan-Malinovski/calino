import { hapticIfEnabled } from '@/lib/haptics'
import styles from './taskFeedback.module.css'

import { useCalendarStore } from '@/store/calendarStore'
import { holdTaskRows } from '../hooks/useTaskRows'

/** Capture the immutable array before the write, but only animate a real edit. */
export function completionFeedback(control: Element) {
  const before = useCalendarStore.getState().events
  return (ids: string[]) => celebrateTask(control, () => holdTaskRows(before, ids))
}

export function celebrateTask(control: Element | null, hold?: () => () => void): void {
  hapticIfEnabled('success')
  if (!control || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const { width, height } = control.getBoundingClientRect()
  if (!width || !height) return
  const release = hold?.()
  const burst = document.createElement('div')
  burst.className = styles.burst
  burst.dataset.component = 'task-completion-burst'
  burst.setAttribute('aria-hidden', 'true')
  function position() {
    if (!control?.isConnected) return
    const rect = control.getBoundingClientRect()
    burst.style.left = `${rect.left + rect.width / 2}px`
    burst.style.top = `${rect.top + rect.height / 2}px`
  }
  position()

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  const tick = document.createElementNS(svg.namespaceURI, 'path')
  tick.setAttribute('d', 'M5 10l3.2 3.2L15 6.5')
  svg.append(tick)
  burst.append(svg)
  for (let i = 0; i < 8; i++) {
    const spark = document.createElement('i')
    spark.style.setProperty('--turn', `${i * 45 + 20}deg`)
    burst.append(spark)
  }
  document.body.append(burst)
  // Follow the checkbox while scrolling or when a previous row finishes.
  let frame = 0
  function follow() {
    if (!control?.isConnected) return // menu actions close their own menu
    position()
    frame = requestAnimationFrame(follow)
  }
  frame = requestAnimationFrame(follow)
  const finish = () => {
    cancelAnimationFrame(frame)
    burst.remove()
    release?.()
  }
  // Wait for the actual CSS animations (including staggered delays). The
  // fallback covers embedded browsers without getAnimations support.
  if (burst.getAnimations) {
    const animations = burst.getAnimations({ subtree: true })
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish)
  } else window.setTimeout(finish, 680)
}
