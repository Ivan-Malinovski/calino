import type { CalendarEvent } from '@/types'
import { useCalendarStore } from '@/store/calendarStore'
import { showToast } from './toast'
import i18n from './i18n'

type CalDAVUpdateFn = (calendarId: string, event: CalendarEvent) => Promise<void>

const categoryKey = (event: CalendarEvent): string => JSON.stringify(event.categories ?? [])

/**
 * Run a store action that rewrites event categories (rename, delete, apply
 * rules), then save every event it changed. The store only changes the local
 * copy, so without this the server and other devices keep the old categories.
 */
export async function syncCategoryChanges(
  mutate: () => void,
  caldavUpdateEvent: CalDAVUpdateFn
): Promise<void> {
  const before = new Map(
    useCalendarStore.getState().events.map((event) => [event.id, categoryKey(event)])
  )
  mutate()
  const { events, calendars } = useCalendarStore.getState()
  const changed = events.filter((event) => before.get(event.id) !== categoryKey(event))

  // One write per calendar object: a series' overrides travel with its master.
  const writes = new Map<string, CalendarEvent>()
  for (const event of changed) {
    const calendar = calendars.find((item) => item.id === event.calendarId)
    if (!calendar?.accountId || calendar.readOnly) continue
    const key = event.resourceHref ?? event.id
    if (!writes.has(key) || !event.recurrenceId) writes.set(key, event)
  }

  let failed = false
  for (const { id, categories } of writes.values()) {
    const latest = useCalendarStore.getState().events.find((event) => event.id === id)
    if (!latest) continue
    // A sync that ran in the meantime may have restored the old categories.
    useCalendarStore.getState().updateEvent(id, { categories })
    try {
      await caldavUpdateEvent(latest.calendarId, { ...latest, categories })
    } catch {
      // The CalDAV hook queues the failed write.
      failed = true
    }
  }
  if (failed) showToast(i18n.t('errors:sync.genericSyncRetry'))
}
