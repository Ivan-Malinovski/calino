// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isoWeekForRow } from '../weekNumber'

describe('isoWeekForRow', () => {
  it.each([26, 27, 28])('labels the row starting on December %i, 2026 as week 53', (day) => {
    expect(isoWeekForRow(new Date(2026, 11, day))).toBe(53)
    expect(isoWeekForRow(new Date(2026, 11, day + 7))).toBe(1)
  })

  it('changes the number when Thursday leaves a rolling seven-day window', () => {
    expect(isoWeekForRow(new Date(2026, 11, 31))).toBe(53)
    expect(isoWeekForRow(new Date(2027, 0, 1))).toBe(1)
  })

  it('handles a row in December whose Thursday belongs to the next ISO year', () => {
    expect(isoWeekForRow(new Date(2024, 11, 29))).toBe(1)
  })
})
