import { create } from 'zustand'
import { config } from '@/config'
import { safeLocalStorage } from '@/lib/storage'
import { compareVersions } from '@/lib/version'

const key = 'calino-discovery'
type Status = 'new' | 'dismissed' | 'explored' | 'included'
interface Discovery {
  lastSeenVersion: string
  upgraded: boolean
  features: Record<string, Status>
}

// Snapshot before the settings store hydrates: a migration can write the new
// defaults, and hosted installations can skip onboarding entirely.
function readDiscovery(): Discovery {
  const raw = safeLocalStorage.getItem(key)
  if (raw) {
    try {
      const saved = JSON.parse(raw) as Discovery
      if (typeof saved.lastSeenVersion === 'string' && saved.features?.today) {
        return {
          ...saved,
          lastSeenVersion:
            compareVersions(saved.lastSeenVersion, config.appVersion) > 0
              ? saved.lastSeenVersion
              : config.appVersion,
        }
      }
    } catch {
      /* Reconstruct from the installation markers below. */
    }
  }
  const upgraded = [
    'calino-settings',
    'calino-storage',
    'calino-contacts',
    'calino-cache-saved:calino-storage',
    'calino-cache-saved:calino-contacts',
    'calino_cookie_notice',
    'calino_caldav_accounts',
  ].some((name) => safeLocalStorage.getItem(name) !== null)
  return {
    lastSeenVersion: config.appVersion,
    upgraded,
    features: { today: upgraded ? 'new' : 'included' },
  }
}

const initial = readDiscovery()
export const existingInstallation = initial.upgraded
const discovery = create<Discovery>(() => initial)
export function useNewToday(): boolean {
  return discovery((state) => state.features.today === 'new')
}

// Only the foreground app records discovery. A headless sync isn't a visit.
export function saveDiscovery(): void {
  safeLocalStorage.setItem(key, JSON.stringify(discovery.getState()))
}

export function finishDiscovery(feature: string, status: 'dismissed' | 'explored'): void {
  const { features } = discovery.getState()
  if (features[feature] !== 'new') return
  discovery.setState({ features: { ...features, [feature]: status } })
  saveDiscovery()
}
