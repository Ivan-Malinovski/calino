import { useConfigStore } from '@/store/configStore'
import { isWriter } from '@/lib/tabSession'

export function hasSyncAccess(): boolean {
  const config = useConfigStore.getState()
  return (
    isWriter() &&
    !config.runtimeConfigFailed &&
    config.runtimeSignIn !== 'required' &&
    !config.checkingMasterPassword &&
    (config.isUnlocked || !(config.hasPreconfiguredAccounts || config.hasPreconfiguredWebcal))
  )
}
