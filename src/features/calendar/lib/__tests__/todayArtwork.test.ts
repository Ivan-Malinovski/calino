import { composition } from '../todayComposition'
import { describe, expect, it } from 'vitest'
import { landscape, occasion, places } from '../todayArtwork'

const today = '2026-05-04'
const event = (title: string) => ({
  title,
  calendarId: 'work',
  id: title,
  start: today,
  end: today,
  isAllDay: true,
})

describe('Today illustrations', () => {
  it.each([
    ['Dinner date', 'hearts'],
    ['Date with Nina', 'hearts'],
    ['Project due date', undefined],
    ['Update API', undefined],
    ['Juleaften', 'christmas'],
    ['Anniversaire de mariage', 'anniversary'],
    ['Cumpleaños de Ana', 'birthday'],
    ['Halloween party', 'halloween'],
    ['Lunar New Year', 'lanterns'],
    ['Concert', 'music'],
    ['Flight to Paris', 'travel'],
    ['SK1234 CPH → OSL', 'travel'],
    ['Boarding: LH 400', 'travel'],
    ['BA-12', 'travel'],
    ['D81234', 'travel'],
    ['ICE 612 to Hamburg', 'train'],
    ['TGV9810', 'train'],
    ['Tog til Aarhus', 'train'],
    ['Train to the airport', 'train'],
    ['Færge til Oslo', 'ferry'],
    ['Cruise', 'ferry'],
    ['Road trip', 'road'],
    ['Bilferie', 'road'],
    ['Travel day', 'journey'],
    ['Business trip', 'journey'],
    ['高铁', 'train'],
    ['Project AB1234', undefined],
    ['TASK1234', undefined],
    ['SK12345', undefined],
    ['Training session', undefined],
    ['Ice cream', undefined],
    ['Diwali', 'lights'],
    ['Pâques', 'easter'],
    ['新年', 'fireworks'],
    ['Beach', 'beach'],
  ])('matches %s', (title, expected) => {
    expect(occasion(today, [event(title!)])).toBe(expected)
  })
  it('prefers tagged contacts over keywords and fixed dates without scanning notes', () => {
    const birthday = { ...event('Ada'), categories: ['birthday'] }
    const wedding = event('Anniversary')
    expect(occasion('2026-12-25', [wedding, birthday])).toBe('birthday')
    expect(occasion('2026-12-25', [birthday, wedding])).toBe('birthday')
    expect(occasion('2026-12-25', [])).toBe('christmas')
    const appointment = { ...event('Planning'), description: 'birthday party', location: 'Beach' }
    expect(occasion(today, [appointment])).toBeUndefined()
  })
  it('prioritizes transport over a generic travel category regardless of sync order', () => {
    const trip = { ...event('Away'), categories: ['Travel'] }
    const service = event('ICE 612')
    expect(occasion(today, [trip, service])).toBe('train')
    expect(occasion(today, [service, trip])).toBe('train')
    expect(occasion(today, [trip])).toBe('journey')
  })
  it('leaves room for the aircraft and its trail throughout a leap year', () => {
    const violations: string[] = []
    for (let i = 0; i < 366; i++) {
      const day = new Date(Date.UTC(2028, 0, i + 1)).toISOString().slice(0, 10)
      for (const phase of ['dawn', 'day', 'dusk', 'night'] as const) {
        const { planeX, planeY, scale, trail, lightX, lightRadius } = composition(
          landscape(day),
          phase,
          'travel'
        )
        const left = planeX - Math.max(50 * scale, 22 * scale + trail)
        if (
          left < lightX + lightRadius + 10 ||
          planeY - 24 * scale < 10 ||
          planeY + 27 * scale > 70 ||
          planeX + 50 * scale > 668
        ) {
          violations.push(`${day} ${phase}`)
        }
      }
    }
    expect(violations).toEqual([])
  })
  it('cycles through all nine regional places and keeps Thai winters tropical', () => {
    const cycle = places.map((_, n) => landscape('2026-01-01', n))
    for (const region of ['japan', 'thailand', 'china']) {
      expect(cycle.filter((s) => s.region === region)).toHaveLength(3)
    }
    for (const scene of cycle) {
      const winter = composition(scene, 'day')
      const summer = composition({ ...scene, season: 'summer' }, 'day')
      expect(winter.tropical).toBe(scene.region === 'thailand')
      expect(winter.monsoon).toBe(false)
      expect(summer.monsoon).toBe(scene.region === 'thailand')
    }
  })
  it('keeps the same day stable and varies the location, season and details', () => {
    expect(landscape(today).variation(12)).toBe(landscape(today).variation(12))
    expect(landscape(today).variation(12)).not.toBe(landscape('2026-05-05').variation(12))
    expect(new Set(places.map((_, i) => landscape(today, i).place))).toEqual(new Set(places))
    expect(landscape(today).season).toBe('spring')
    expect(landscape(today, 0, true).season).toBe('autumn')
  })
})
