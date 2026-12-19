import { useState, useEffect } from 'react'

/** Refresh a running view or editor, including after a phone wakes from sleep. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(id)
      if (document.hidden) return
      const time = new Date()
      setNow(time)
      id = setTimeout(refresh, 60000 - (time.getTime() % 60000))
    }
    id = setTimeout(refresh, 60000 - (Date.now() % 60000))
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(id)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return now
}
