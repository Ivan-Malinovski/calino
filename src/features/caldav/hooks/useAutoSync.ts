import { useEffect, useEffectEvent, useRef } from 'react'
import { isDesktop } from '@/features/desktop/tauri'
import { useTabWriter } from '@/hooks/useTabWriter'
import { useSettingsStore } from '@/store/settingsStore'
import { useCalDAV, wasSignInRejected } from './useCalDAV'

const MINUTE = 60_000

/**
 * Fetches server changes while the app stays open. The sidebar owns the first
 * sync, and the wall display has its own timer, so mount this only in the
 * normal app.
 */
export function useAutoSync(): void {
  const { accounts, syncAccount } = useCalDAV()
  const minutes = useSettingsStore((state) => state.autoSyncMinutes)
  const writer = useTabWriter()
  const lastRun = useRef(0)
  const running = useRef(false)

  const run = useEffectEvent(async () => {
    // The desktop app keeps syncing in the tray, where its reminders still fire.
    if (running.current || !navigator.onLine || (document.hidden && !isDesktop)) return
    running.current = true
    lastRun.current = Date.now()
    try {
      for (const { id } of accounts) {
        // Repeating a refused password could lock the account on the server.
        if (wasSignInRejected(id)) continue
        try {
          await syncAccount(id)
        } catch (error) {
          console.warn(`[CalDAV] Automatic sync failed for account ${id}:`, error)
        }
      }
    } finally {
      running.current = false
    }
  })

  const enabled = writer && minutes > 0 && accounts.length > 0
  useEffect(() => {
    if (!enabled) return
    // The startup sync has just run, so an early focus event needs no second one.
    lastRun.current = Date.now()
    let reconnect: ReturnType<typeof setTimeout> | undefined
    const timer = setInterval(() => void run(), minutes * MINUTE)
    const handleReturn = (): void => {
      if (!document.hidden && Date.now() - lastRun.current >= MINUTE) void run()
    }
    // Unlike focus, a reconnect always means a fetch may have been missed.
    const handleOnline = (): void => {
      clearTimeout(reconnect)
      reconnect = setTimeout(() => void run(), Math.max(0, lastRun.current + MINUTE - Date.now()))
    }
    window.addEventListener('focus', handleReturn)
    document.addEventListener('visibilitychange', handleReturn)
    window.addEventListener('online', handleOnline)
    return () => {
      clearInterval(timer)
      clearTimeout(reconnect)
      window.removeEventListener('focus', handleReturn)
      document.removeEventListener('visibilitychange', handleReturn)
      window.removeEventListener('online', handleOnline)
    }
  }, [enabled, minutes])
}
