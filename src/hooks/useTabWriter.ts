import { useSyncExternalStore } from 'react'
import { isWriter, subscribeTab } from '@/lib/tabSession'

export function useTabWriter(): boolean {
  return useSyncExternalStore(subscribeTab, isWriter)
}
