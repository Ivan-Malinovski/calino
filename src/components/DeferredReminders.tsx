import { useNotifications } from '@/hooks/useNotifications'
import { useCalendarMirror } from '@/hooks/useCalendarMirror'

export default function DeferredReminders(): null {
  // Mirror status must exist before notifications decide who schedules them.
  useCalendarMirror()
  useNotifications()
  return null
}
