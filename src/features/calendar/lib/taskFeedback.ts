import { hapticIfEnabled } from '@/lib/haptics'
import styles from './taskFeedback.module.css'

/** A short-lived overlay: completing a task can immediately remove its row,
 * close a menu or move the task to another group. Never delay the actual edit. */
export function celebrateTask(control: Element | null): void {
  hapticIfEnabled('success')
  if (!control || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const { left, top, width, height } = control.getBoundingClientRect()
  if (!width || !height) return
  const burst = document.createElement('div')
  burst.className = styles.burst
  burst.dataset.component = 'task-completion-burst'
  burst.setAttribute('aria-hidden', 'true')
  burst.style.left = `${left + width / 2}px`
  burst.style.top = `${top + height / 2}px`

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
  window.setTimeout(() => burst.remove(), 680)
}
