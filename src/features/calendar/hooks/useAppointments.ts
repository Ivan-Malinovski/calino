import { useMemo } from 'react'
import { useCalendarStore } from '@/store/calendarStore'
import { useHomeTimezone } from '@/lib/homeTimezone'
import { addDays } from '@/lib/datetime'
import { appointments } from '../lib/availability'

/** Include overnight recurrences and travel for early meetings the following day. */
export function useAppointments(first: string, last: string) {
  useHomeTimezone()
  useCalendarStore((s) => s.rangeExpansionVersion)
  const query = useCalendarStore((s) => s.getEventsForDateRange)
  // The range cache returns the same array until data, visibility or zone changes.
  const events = query(addDays(first, -1), addDays(last, 1), true)
  return useMemo(() => appointments(events), [events])
}
