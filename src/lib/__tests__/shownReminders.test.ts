import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLocalStorageMock } from '@/test/storageMock'
import { readShownReminders, recordShownReminders, SHOWN_REMINDERS_KEY } from '../shownReminders'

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
