import { describe, expect, it } from 'vitest'
import ICAL from 'ical.js'
import {
  conferencePropertiesFromResource,
  meetingLink,
  readConferenceProperties,
  restoreConferenceProperties,
} from '../conferenceLinks'
import { parseICALData, eventsToICAL } from '@/features/caldav/adapter/iCalendarAdapter'
import { patchICALData } from '@/features/caldav/adapter/icalPatch'
import { recurrenceIdICALString } from '@/features/caldav/adapter/icalTypeMapping'

function calendar(lines: string[]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Test//EN',
    ...lines,
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}
function event(lines: string[], uid = 'conference-uid'): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTART:20270101T120000Z',
    'DTEND:20270101T130000Z',
    'SUMMARY:Conference',
    ...lines,
    'END:VEVENT',
  ]
}
const valid =
  'CONFERENCE;LABEL="Team call";FEATURE=VIDEO,SCREEN;X-META=keep:https://example.com/team?room=1#join'
const google = 'X-GOOGLE-CONFERENCE;X-META=google:https://example.com/google'
const phone = 'CONFERENCE;FEATURE=PHONE:tel:+4512345678'
const lines = [google, phone, valid]

function conferenceByComponent(ics: string) {
  return new ICAL.Component(ICAL.parse(ics))
    .getAllSubcomponents('vevent')
    .map(readConferenceProperties)
}

describe('conference link selection', () => {
  it('prefers the first valid standard property regardless of raw property order', () => {
    expect(meetingLink(lines)).toEqual({
      url: 'https://example.com/team?room=1#join',
      label: 'Team call',
    })
    expect(meetingLink([valid, 'CONFERENCE:https://example.com/second'])?.url).toBe(
      'https://example.com/team?room=1#join'
    )
  })
  it('uses the first valid fallback, and preserves a Google label', () => {
    expect(meetingLink([phone, 'CONFERENCE:https:///broken', google])).toEqual({
      url: 'https://example.com/google',
      label: undefined,
    })
    expect(meetingLink(['X-GOOGLE-CONFERENCE;LABEL=Google:http://example.com/call'])).toEqual({
      url: 'http://example.com/call',
      label: 'Google',
    })
  })
  it.each([
    'javascript:alert(1)',
    'data:text/html,test',
    'file:///etc/passwd',
    'https:///example.com',
    'https://user:pass@example.com',
    'https://example.com/a b',
    'Room https://example.com/a',
    'https://example.com/%invalid',
  ])('rejects %s', (url) => {
    expect(meetingLink([`CONFERENCE:${url}`])).toBeUndefined()
  })
  it('ignores injected property names or multi-line cached properties', () => {
    expect(
      meetingLink([
        'LOCATION:https://example.com',
        'CONFERENCE:https://example.com\r\nSUMMARY:Injected',
      ])
    ).toBeUndefined()
    const comp = new ICAL.Component('vevent')
    restoreConferenceProperties(comp, [
      'LOCATION:https://example.com',
      'CONFERENCE:https://example.com\r\nSUMMARY:Injected',
    ])
    expect(comp.getAllProperties()).toHaveLength(0)
  })
  it('keeps label as plain text and neutralizes direction and control characters', () => {
    expect(
      meetingLink(['CONFERENCE;LABEL="<b>Team</b>^nMeeting\u202e":https://example.com'])?.label
    ).toBe('<b>Team</b> Meeting')
  })
  it('does not require a label or display absent conferencing metadata', () => {
    expect(meetingLink(['CONFERENCE;LABEL="  ":https://example.com'])).toEqual({
      url: 'https://example.com',
      label: undefined,
    })
    expect(meetingLink()).toBeUndefined()
  })
})

describe('conference fidelity', () => {
  const source = calendar(event(lines))
  it('round-trips every property and parameter after cache serialization and unrelated edits', () => {
    const parsed = parseICALData(source, 'cal')[0]!
    const cached = JSON.parse(JSON.stringify(parsed)) as typeof parsed
    expect(meetingLink(cached.conferenceProperties)?.label).toBe('Team call')
    const original = conferenceByComponent(source)
    expect(conferenceByComponent(eventsToICAL([{ ...cached, title: 'New title' }]))).toEqual(
      original
    )
    expect(
      conferenceByComponent(patchICALData(source, [{ ...cached, title: 'New title' }])!)
    ).toEqual(original)
    // Existing server raw fields win even if the cached event is older.
    const updated = calendar(event([google]))
    expect(
      conferenceByComponent(patchICALData(updated, [{ ...cached, title: 'New title' }])!)
    ).toEqual(conferenceByComponent(updated))
  })
  it('keeps master and detached occurrence details distinct; new detached instance carries its source metadata', () => {
    const series = calendar([
      ...event([...lines, 'RRULE:FREQ=DAILY;COUNT=3']),
      ...event(['RECURRENCE-ID:20270102T120000Z', 'CONFERENCE:https://example.com/override']),
    ])
    const parsed = parseICALData(series, 'cal')
    const master = parsed.find((e) => !e.recurrenceId)!
    const override = parsed.find((e) => e.recurrenceId)!
    expect(meetingLink(master.conferenceProperties)?.url).toBe(
      'https://example.com/team?room=1#join'
    )
    expect(meetingLink(override.conferenceProperties)?.url).toBe('https://example.com/override')
    expect(
      conferencePropertiesFromResource(series, override, recurrenceIdICALString(override))
    ).toEqual(override.conferenceProperties)
    expect(conferencePropertiesFromResource(series, master, '')).toEqual(
      master.conferenceProperties
    )
    expect(conferencePropertiesFromResource(series, { id: 'wrong' }, '')).toBeUndefined()
    const edited = patchICALData(series, [master, { ...override, title: 'Edited occurrence' }])!
    expect(conferenceByComponent(edited)).toEqual(conferenceByComponent(series))
    const newOverride = {
      ...master,
      id: 'new-occurrence',
      recurrenceId: '2027-01-03T12:00:00.000Z',
      recurrenceMasterId: master.id,
      rruleString: undefined,
      recurrence: undefined,
    }
    expect(
      conferenceByComponent(patchICALData(series, [master, override, newOverride])!)[2]
    ).toEqual(master.conferenceProperties)
  })
  it('does not parse conferencing properties as actionable links on VTODO', () => {
    const task = calendar([
      'BEGIN:VTODO',
      'UID:task',
      'DUE:20270101T120000Z',
      'SUMMARY:Task',
      valid,
      'END:VTODO',
    ])
    expect(parseICALData(task, 'cal')[0]?.conferenceProperties).toBeUndefined()
  })
})
