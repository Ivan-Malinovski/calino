import { describe, it, expect, beforeEach } from 'vitest'
import type { CalendarEvent } from '@/types'
import { matchingEventPlace, useLocationSettingsStore } from '../locationSettingsStore'

const event: CalendarEvent = {
  id: 'one',
  uid: 'one',
  calendarId: 'a',
  title: 'Example',
  start: '2027-01-01T10:00:00Z',
  end: '2027-01-01T11:00:00Z',
  isAllDay: false,
  location: 'Example place',
}
const place = { label: 'Example place', lat: 55, lon: 12 }
const store = useLocationSettingsStore.getState
describe('committed event coordinate associations', () => {
  beforeEach(() => store().clearPlaces())
  it('only matches committed event identity, label and exact revision', () => {
    store().rememberPlace(event, place)
    expect(matchingEventPlace(store().places, event)).toMatchObject(place)
    expect(matchingEventPlace(store().places, { ...event, id: 'two' })).toBeUndefined()
    expect(matchingEventPlace(store().places, { ...event, calendarId: 'b' })).toBeUndefined()
    expect(matchingEventPlace(store().places, { ...event, uid: 'other' })).toBeUndefined()
    expect(
      matchingEventPlace(store().places, { ...event, recurrenceId: '2027-01-01' })
    ).toBeUndefined()
    expect(matchingEventPlace(store().places, { ...event, etag: 'changed' })).toBeUndefined()
    expect(matchingEventPlace(store().places, { ...event, location: 'Changed' })).toBeUndefined()
  })
  it('does not replace another event having same label, never revives cleared record', () => {
    const original = store().rememberPlace(event, place)!
    const two = { ...event, id: 'two', uid: 'two' }
    store().rememberPlace(two, { ...place, lat: 56 })
    expect(matchingEventPlace(store().places, event)?.lat).toBe(55)
    expect(matchingEventPlace(store().places, two)?.lat).toBe(56)
    store().forgetEvent(event.id)
    store().refreshPlace(original, { ...event, etag: 'late', syncStatus: 'synced' })
    expect(matchingEventPlace(store().places, event)).toBeUndefined()
    expect(matchingEventPlace(store().places, two)?.lat).toBe(56)
  })
  it('forgets superseded sync associations and deleted calendars', () => {
    store().rememberPlace(event, place)
    store().reconcileEventChanges([{ ...event, location: 'Different address' }], [])
    store().reconcileEventChanges([event], [])
    expect(matchingEventPlace(store().places, event)).toBeUndefined()
    store().rememberPlace(event, place)
    store().forgetCalendar(event.calendarId)
    expect(store().places).toEqual([])
  })
  it('refreshes only own record when sync confirms a new revision', () => {
    const original = store().rememberPlace(event, place)!
    store().refreshPlace(original, { ...event, etag: 'v2', syncStatus: 'pending' })
    expect(matchingEventPlace(store().places, { ...event, etag: 'v2' })).toBeUndefined()
    store().refreshPlace(original, {
      ...event,
      etag: 'v2',
      resourceHref: '/one.ics',
      syncStatus: 'synced',
    })
    expect(
      matchingEventPlace(store().places, { ...event, etag: 'v2', resourceHref: '/one.ics' })
    ).toMatchObject(place)
  })
})
