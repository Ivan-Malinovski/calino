// A title marker is advisory only. Ownership always stays with Web Locks / IDB.
// This channel handles the title marker only. Editing uses the separate tab session.
export function tabSignal(): BroadcastChannel | null {
  try {
    return new BroadcastChannel('calino-writer-location')
  } catch {
    return null
  }
}

export function markActiveTab(): () => void {
  const channel = tabSignal()
  if (!channel) return () => {}
  let original: string | undefined
  let timer: number | undefined
  const restore = () => {
    clearTimeout(timer)
    if (original !== undefined) document.title = original
    original = undefined
    window.removeEventListener('focus', restore)
  }
  channel.onmessage = ({ data }) => {
    if (data !== 'locate') return
    original ??= document.title
    document.title = `◆ ${original}`
    clearTimeout(timer)
    timer = window.setTimeout(restore, 20000)
    window.addEventListener('focus', restore)
    channel.postMessage('marked')
  }
  return () => {
    restore()
    channel.close()
  }
}
