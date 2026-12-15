import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLocalStorageMock } from '@/test/storageMock'
import {
  purgeLegacyShownReminders,
  readShownReminders,
  recordShownReminders,
  SHOWN_REMINDERS_KEY,
} from '../shownReminders'

const storage = createLocalStorageMock()
beforeEach(() => storage.install())

afterEach(() => {
  vi.restoreAllMocks()
  storage.reset()
})

it('discards expired or invalid entries and merges a new batch with recent history', () => {
  localStorage.setItem(
    SHOWN_REMINDERS_KEY,
    JSON.stringify([
      ['old', 9],
      ['recent', 11],
      ['bad', null],
    ])
  )
  recordShownReminders(new Map([['new', 12]]), 10)
  expect([...readShownReminders(10)]).toEqual([
    ['recent', 11],
    ['new', 12],
  ])
  expect(localStorage.getItem(SHOWN_REMINDERS_KEY)).not.toContain('old')
})

it('tolerates corrupt or unavailable storage', () => {
  localStorage.setItem(SHOWN_REMINDERS_KEY, '{broken')
  expect(readShownReminders(0).size).toBe(0)
  vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
    throw new Error('unavailable')
  })
  expect(() => recordShownReminders(new Map([['new', 12]]), 10)).not.toThrow()
})

it('purges records keyed by the old Reminder.id format and keeps current ones', () => {
  localStorage.setItem(
    SHOWN_REMINDERS_KEY,
    JSON.stringify([
      ['calino-evt-0b9f6a52-3c1d-4e7a-9d2e-5f4c8a1b7e36', 11],
      ['calino-evt-task-due', 12],
      ['calino-evt-15-popup', 13],
      ['calino-evt--10-email', 14],
    ])
  )
  expect(purgeLegacyShownReminders(10)).toBe(true)
  expect([...readShownReminders(10)]).toEqual([
    ['calino-evt-15-popup', 13],
    ['calino-evt--10-email', 14],
  ])
  // Nothing legacy left: no second purge, and storage is not rewritten.
  vi.mocked(localStorage.setItem).mockClear()
  expect(purgeLegacyShownReminders(10)).toBe(false)
  expect(localStorage.setItem).not.toHaveBeenCalled()
})
