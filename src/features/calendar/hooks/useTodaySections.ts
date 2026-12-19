import { createContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '@/store/settingsStore'

export const OpenTodayOptions = createContext<() => void>(() => {})

export const parts = {
  banner: ['eventArt'],
  schedule: ['gaps', 'allDay'],
  tasks: ['due', 'overdue', 'upcoming'],
  journal: [],
  tomorrow: [],
} as const

export type Card = keyof typeof parts
export type TodaySection = Card | (typeof parts)[Card][number]

export function useSectionLabel() {
  const { t } = useTranslation('calendar')
  return (key: TodaySection) => (key === 'tasks' ? t('views.header.tasksTab') : t(`today.${key}`))
}

export function setSectionVisible(key: TodaySection, visible: boolean) {
  const { todayHiddenSections: hidden, updateSettings } = useSettingsStore.getState()
  const next = new Set(hidden)
  if (visible) next.delete(key)
  else next.add(key)
  updateSettings({
    todayHiddenSections: [...next],
    ...(key === 'journal' && visible ? { journalEnabled: true } : {}),
  })
}
