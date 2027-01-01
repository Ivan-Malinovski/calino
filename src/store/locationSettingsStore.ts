import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { safeLocalStorage } from '@/lib/storage'
import { encryptPassword, decryptPassword, type EncryptedData } from '@/lib/crypto'
import { validPoint, type Place } from '@/features/calendar/lib/onlineLocations'

interface LocationSettings {
  keyEncrypted: EncryptedData | null
  places: Place[]
  saveKey: (value: string) => Promise<void>
  readKey: () => Promise<string | null>
  rememberPlace: (place: Place) => void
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
      rememberPlace: (place) => {
        if (!validPoint(place.lat, place.lon)) return
        set({
          places: [place, ...get().places.filter((p) => p.label !== place.label)].slice(0, 200),
        })
      },
    }),
    { name: 'calino-location-settings', storage: createJSONStorage(() => safeLocalStorage) }
  )
)
