import { describe, it, expect } from 'vitest'
import type { CalendarEvent } from '@/types'
import { pointFromRaw } from '../importedEventPoint'

const event: CalendarEvent = {
  id: 'test',
  uid: 'test',
  resourceHref: 'https://example.test/a.ics',
  etag: 'v1',
  calendarId: 'a',
  title: 'Example',
  start: '2027-01-01T10:00:00Z',
  end: '2027-01-01T11:00:00Z',
  isAllDay: false,
  location: 'Example place',
}
const ics = (extra = 'GEO:52.52;13.405') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:test',
    'LOCATION:Example place',
    extra,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
describe('read-only imported point', () => {
  it('only accepts a matching exact current raw event', () => {
    expect(pointFromRaw(event, { ics: ics(), etag: 'v1' })).toEqual({
      label: 'Example place',
      lat: 52.52,
      lon: 13.405,
    })
    expect(pointFromRaw(event, { ics: ics(), etag: 'v2' })).toBeUndefined()
    expect(pointFromRaw({ ...event, uid: 'other' }, { ics: ics(), etag: 'v1' })).toBeUndefined()
    expect(
      pointFromRaw({ ...event, location: 'Changed' }, { ics: ics(), etag: 'v1' })
    ).toBeUndefined()
    expect(
      pointFromRaw({ ...event, syncStatus: 'pending' }, { ics: ics(), etag: 'v1' })
    ).toBeUndefined()
  })
  it.each([
    'GEO:120;13',
    'GEO:52;181',
    'GEO:NaN;13',
    'GEO:52;13\r\nGEO:42;12',
    'GEO:52;13\r\nRRULE:FREQ=DAILY',
    'GEO:52;13\r\nRECURRENCE-ID:20270101T100000Z',
  ])('rejects invalid or ambiguous raw %s', (extra) => {
    expect(pointFromRaw(event, { ics: ics(extra), etag: 'v1' })).toBeUndefined()
  })
})
