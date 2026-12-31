// Windows 11: tint the native title bar with the app's own canvas and ink
// colours, and follow theme changes. The native caption buttons stay, so Snap
// Layouts keep working. Elsewhere this does nothing.
(() => {
  if (!navigator.userAgent.includes('Windows')) return

  let probe
  let last = ''
  const channels = (css) =>
    (css.match(/[\d.]+/g) || []).slice(0, 3).map((n) => Math.round(Number(n)))

  const sync = () => {
    const invoke = window.__TAURI__?.core?.invoke
    if (!invoke || !document.body) return
    if (!probe) {
      // Resolves the theme tokens to rgb() whatever form the theme wrote them in.
      probe = document.createElement('div')
      probe.hidden = true
      probe.style.cssText = 'background-color: var(--color-bg); color: var(--color-text)'
      document.body.append(probe)
    }
    const style = getComputedStyle(probe)
    if (style.backgroundColor === 'rgba(0, 0, 0, 0)') return // theme not applied yet
    const background = channels(style.backgroundColor)
    const text = channels(style.color)
    const material = !!document.documentElement.dataset.windowMaterial
    const key = `${background}|${text}|${material}`
    if (key === last) return
    last = key
    invoke('set_titlebar_colors', { background, text, material }).catch(() => {
      last = ''
    })
  }

  let queued = false
  const schedule = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      sync()
    })
  }

  const start = () => {
    // Theme switches change attributes on <html> and the <style> tags in <head>.
    new MutationObserver(schedule).observe(document.documentElement, { attributes: true })
    new MutationObserver(schedule).observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    // A Windows light/dark switch resets the frame colours; re-apply after it.
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      last = ''
      setTimeout(schedule, 100)
    })
    schedule()
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
})()
