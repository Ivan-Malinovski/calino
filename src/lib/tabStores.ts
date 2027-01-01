// Loaded by foreground only, after the initial hydration gates.
import { stopPush } from '@/features/desktop/push/control'
import { cacheBlocked, cacheStatus, prepareWriter } from './cacheStorage'
import { registerTabCoordinator, isWriter } from './tabSession'
import { useCalendarStore } from '@/store/calendarStore'
import { useContactStore } from '@/store/contactStore'
import { toast } from 'sonner'
import { useHistoryStore } from '@/store/historyStore'
import { useProgressStore } from '@/store/progressStore'
import { useSettingsStore } from '@/store/settingsStore'
import { useSmartDefaultsStore } from '@/store/smartDefaultsStore'
import { useLocationSettingsStore } from '@/store/locationSettingsStore'
import { useAIVisionSettingsStore } from '@/store/aiVisionSettingsStore'
import { useWebMCPSettings } from '@/features/webmcp/settings'
import { useConfigStore } from '@/store/configStore'
import { withBase } from './basePath'

const preferences = [
  useSettingsStore,
  useSmartDefaultsStore,
  useAIVisionSettingsStore,
  useLocationSettingsStore,
  useWebMCPSettings,
]

export function connectTabStores(): void {
  window.addEventListener('storage', ({ key }) => {
    if (isWriter()) return
    const store = preferences.find((s) => s.persist.getOptions().name === key)
    void store?.persist.rehydrate()
  })

  async function read(entry?: string): Promise<void> {
    if (entry !== 'calino-contacts') {
      await useCalendarStore.persist.rehydrate()
      useCalendarStore.getState().bumpVersion()
    }
    if (entry !== 'calino-storage') {
      await useContactStore.persist.rehydrate()
      if (typeof indexedDB !== 'undefined') {
        const { restoreContactPhotos } = await import('./contactPhotoSync')
        await restoreContactPhotos()
      }
    }
    if (cacheBlocked()) throw new Error('Could not read the calendar')
  }

  registerTabCoordinator({
    async refresh(promoting, entry) {
      if (!promoting) return read(entry)
      for (const store of preferences) await store.persist.rehydrate()
      await prepareWriter(read)
    },
    blocker(manual) {
      const storage = cacheStatus()
      if (storage || useProgressStore.getState().tasks.length) return storage ?? 'saving'
      const state = useCalendarStore.getState()
      const config = useConfigStore.getState()
      if (!config.configLoaded || config.checkingMasterPassword) return 'saving'
      if (
        state.isJournalModalOpen ||
        state.showAddCalendar ||
        location.pathname === withBase('/settings') ||
        location.pathname === withBase('/setup') ||
        document.querySelector(
          '[data-tab-busy="true"], [role="dialog"]:not([data-component="modal-card"]):not([data-component="event-preview"]), [aria-grabbed="true"]'
        )
      )
        return 'busy'
      if (state.isModalOpen && !manual) return 'draft'
    },
    leave() {
      stopPush()
      // An undo from the last editing session could erase another tab's work.
      useHistoryStore.getState().clear()
      toast.dismiss()
    },
  })
}
