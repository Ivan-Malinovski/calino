import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { safeLocalStorage } from '@/lib/storage'
import { encryptPassword, decryptPassword, type EncryptedData } from '@/lib/crypto'
import type { CalendarEvent } from '@/types'
import { validPoint, type Place } from '@/features/calendar/lib/onlineLocations'

export interface EventPlace extends Place {
  eventId: string
  calendarId: string
  uid: string
  recurrenceId: string
  etag?: string
  resourceHref?: string
}
export function eventPlaceIdentity(event: CalendarEvent): string {
  return JSON.stringify([
    event.id,
    event.calendarId,
    event.uid || event.id,
    event.recurrenceId || '',
  ])
}
function recordIdentity(record: EventPlace): string {
  return JSON.stringify([record.eventId, record.calendarId, record.uid, record.recurrenceId])
}
export function matchingEventPlace(
  records: EventPlace[],
  event: CalendarEvent
): EventPlace | undefined {
  return records.find(
    (record) =>
      recordIdentity(record) === eventPlaceIdentity(event) &&
      record.label === event.location &&
      record.etag === event.etag &&
      record.resourceHref === event.resourceHref &&
      validPoint(record.lat, record.lon)
  )
}

interface LocationSettings {
  keyEncrypted: EncryptedData | null
  places: EventPlace[]
  saveKey: (value: string) => Promise<void>
  readKey: () => Promise<string | null>
  rememberPlace: (event: CalendarEvent, place: Place) => EventPlace | undefined
  forgetEvent: (id: string) => void
  forgetCalendar: (id: string) => void
  reconcileEventChanges: (upserts: CalendarEvent[], deleteIds: string[]) => void
  refreshPlace: (original: EventPlace, event: CalendarEvent) => void
  clearPlaces: () => void
}

export const useLocationSettingsStore = create<LocationSettings>()(
  persist(
    (set, get) => ({
      keyEncrypted: null,
      places: [],
      saveKey: async (value) => {
        set({ keyEncrypted: value.trim() ? await encryptPassword(value.trim()) : null })
      },
      readKey: async () => {
        const key = get().keyEncrypted
        return key ? decryptPassword(key) : null
      },
      clearPlaces: () => set({ places: [] }),
      forgetEvent: (id) => {
        if (get().places.some((p) => p.eventId === id))
          set({ places: get().places.filter((p) => p.eventId !== id) })
      },
      forgetCalendar: (id) => {
        if (get().places.some((p) => p.calendarId === id))
          set({ places: get().places.filter((p) => p.calendarId !== id) })
      },
      reconcileEventChanges: (upserts, deleteIds) => {
        const records = get().places
        if (!records.length) return
        const byId = new Map(upserts.map((event) => [event.id, event]))
        const deleted = new Set(deleteIds)
        const retained = records.filter((record) => {
          const event = byId.get(record.eventId)
          if (event) return !!matchingEventPlace([record], event)
          return !deleted.has(record.eventId)
        })
        if (retained.length !== records.length) set({ places: retained })
      },
      rememberPlace: (event, place) => {
        if (!validPoint(place.lat, place.lon) || place.label !== event.location) return
        const record: EventPlace = {
          ...place,
          eventId: event.id,
          calendarId: event.calendarId,
          uid: event.uid || event.id,
          recurrenceId: event.recurrenceId || '',
          etag: event.etag,
          resourceHref: event.resourceHref,
        }
        set({
          places: [record, ...get().places.filter((p) => p.eventId !== event.id)].slice(0, 200),
        })
        return record
      },
      refreshPlace: (original, event) => {
        // Only refresh the record placed by this save, never a cleared or
        // replaced association from another editor. Sync may advance ETag.
        if (
          !get().places.includes(original) ||
          recordIdentity(original) !== eventPlaceIdentity(event) ||
          original.label !== event.location ||
          (original.resourceHref && original.resourceHref !== event.resourceHref) ||
          ((original.etag !== event.etag || original.resourceHref !== event.resourceHref) &&
            event.syncStatus !== 'synced')
        )
          return
        set({
          places: get().places.map((p) =>
            p === original ? { ...p, etag: event.etag, resourceHref: event.resourceHref } : p
          ),
        })
      },
    }),
    {
      name: 'calino-location-settings',
      storage: createJSONStorage(() => safeLocalStorage),
      version: 1,
      migrate: (state) => ({ ...(state as LocationSettings), places: [] }),
    }
  )
)
