import { describe, it, expect } from 'vitest'
import { daylight, skyPhase, lunarPhase, validLocation } from '../todaySky'
const copenhagen = { latitude: 55.68, longitude: 12.57 }
const tromso = { latitude: 69.65, longitude: 18.96 }
const days = 86400000
const noon = (day: string) => Date.parse(day + 'T12:00Z')
describe('local daylight', () => {
  it('uses the calendar clock unless a valid position is supplied', () => {
    const now = new Date('2026-12-14T06:00Z')
    expect(skyPhase(now, 7)).toBe('dawn')
    expect(skyPhase(now, 7, copenhagen)).toBe('night')
    expect(validLocation({ latitude: -91, longitude: 15 })).toBe(false)
    expect(validLocation({ latitude: 0, longitude: 0 })).toBe(true)
  })
  it('computes midsummer Copenhagen sunrise and sunset in UTC', () => {
    const start = Date.parse('2026-06-20T22:00Z')
    const { rise, set } = daylight(start, start + days, copenhagen)
    expect(Math.abs(rise! - Date.parse('2026-06-21T02:25Z'))).toBeLessThan(5 * 60000)
    expect(Math.abs(set! - Date.parse('2026-06-21T19:58Z'))).toBeLessThan(5 * 60000)
  })
  it('distinguishes polar day and polar night, including a midnight sun', () => {
    const summer = noon('2026-06-21') - days / 2,
      winter = noon('2026-12-21') - days / 2
    expect(daylight(summer, summer + days, tromso)).toEqual({ continuous: 'polarDay' })
    expect(daylight(winter, winter + days, tromso)).toEqual({ continuous: 'polarNight' })
    expect(skyPhase(new Date(summer), 0, tromso)).toBe('day')
    expect(skyPhase(new Date(winter), 0, tromso)).toBe('night')
  })
  it('keeps sunrise in dawn at the equinox', () => {
    expect(skyPhase(new Date('2026-03-20T06:08Z'), 6, { latitude: 0, longitude: 0 })).toBe('dawn')
  })
  it('follows lunar illumination from new to full', () => {
    const phase = lunarPhase(Date.parse('2024-04-08T18:21Z'))
    expect(Math.min(phase, 1 - phase)).toBeLessThan(0.01)
    expect(lunarPhase(Date.parse('2024-04-23T23:49Z'))).toBeCloseTo(0.5, 2)
  })
})
