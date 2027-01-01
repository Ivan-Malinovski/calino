import type { JSX } from 'react'
import { useEffect } from 'react'
import { useCardDAV } from '@/features/carddav/hooks/useCardDAV'
import { AIPhotoImportRoot } from '@/features/aiVision/components/AIPhotoImportRoot'
import { useCalendarMirror } from '@/hooks/useCalendarMirror'
import { useNotifications } from '@/hooks/useNotifications'
import { useNativeKeyboard } from '@/hooks/useNativeKeyboard'
import { initContactPhotos } from '@/lib/contactPhotoSync'
import { pruneRawIcs } from '@/lib/rawIcsStore'
import { useWebMCP } from '@/features/webmcp/useWebMCP'

function CalendarReminders(): null {
  // Mirror status must exist before notifications decide who schedules them.
  useCalendarMirror()
  useNotifications()
  return null
}

/** Calendar integrations that can safely initialize after the first paint. */
export default function DeferredCalendarIntegrations({
  reminders,
}: {
  reminders: boolean
}): JSX.Element {
  useCardDAV()
  useWebMCP()

  useEffect(() => {
    void initContactPhotos()
    void pruneRawIcs().catch(() => {})
  }, [])

  useNativeKeyboard()

  return (
    <>
      {reminders && <CalendarReminders />}
      <AIPhotoImportRoot />
    </>
  )
}
