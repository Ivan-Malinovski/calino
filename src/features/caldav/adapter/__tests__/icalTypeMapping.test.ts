import { describe, it, expect } from 'vitest'
import ICAL from 'ical.js'
import {
  icalEventToCalendarEvent,
  calendarEventToIcalComponent,
  calendarEventToIcalVjournal,
  icalVjournalToCalendarEvent,
  icalVtodoToCalendarEvent,
  calendarEventToIcalVtodo,
  parseAppleTravelDuration,
} from '../icalTypeMapping'
import type { CalendarEvent } from '@/types'

// ---------------------------------------------------------------------------
// Helper: create a VEVENT ICAL.Component from raw iCal string
// ---------------------------------------------------------------------------
function createVevent(iCalStr: string): ICAL.Component {
  const jCal = ICAL.parse(iCalStr)
  const comp = new ICAL.Component(jCal)
  const vevents = comp.getAllSubcomponents('vevent')
  if (vevents.length === 0) throw new Error('No VEVENT found in iCal string')
  return vevents[0]
}

// ---------------------------------------------------------------------------
// Bug 25: Floating time timezone flip
// ---------------------------------------------------------------------------
describe('Bug 25: Floating time timezone flip', () => {
  it('preserves floating datetime values without timezone conversion', () => {
    // A floating time (no Z, no TZID) should be preserved as-is
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:floating-test-1',
      'SUMMARY:Floating Event',
      'DTSTART:20250615T140000',
      'DTEND:20250615T150000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    // The date string should preserve the original values, not be shifted
    expect(event.start).toBe('2025-06-15T14:00:00')
    expect(event.end).toBe('2025-06-15T15:00:00')
    expect(event.isAllDay).toBe(false)
  })

  it('preserves UTC datetimes with Z suffix', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:utc-test-1',
      'SUMMARY:UTC Event',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    // UTC times go through toJSDate().toISOString() which adds .000
    expect(event.start).toContain('2025-06-15T14:00:00')
    expect(event.start).toContain('Z')
    expect(event.end).toContain('2025-06-15T15:00:00')
    expect(event.end).toContain('Z')
  })

  it('preserves floating times at midnight', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:floating-midnight',
      'SUMMARY:Midnight Event',
      'DTSTART:20250101T000000',
      'DTEND:20250101T010000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.start).toBe('2025-01-01T00:00:00')
    expect(event.end).toBe('2025-01-01T01:00:00')
  })

  it('preserves floating times with seconds', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:floating-seconds',
      'SUMMARY:Seconds Event',
      'DTSTART:20250615T143045',
      'DTEND:20250615T153045',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.start).toBe('2025-06-15T14:30:45')
    expect(event.end).toBe('2025-06-15T15:30:45')
  })

  it('does not shift floating times across timezone boundaries', () => {
    // Even if the system timezone is UTC, a floating time at 23:00
    // should NOT become 00:00 the next day
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:floating-boundary',
      'SUMMARY:Boundary Event',
      'DTSTART:20251231T230000',
      'DTEND:20260101T010000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.start).toBe('2025-12-31T23:00:00')
    expect(event.end).toBe('2026-01-01T01:00:00')
  })
})

// ---------------------------------------------------------------------------
// Bug 26: Absolute reminder trigger uses Date.now()
// ---------------------------------------------------------------------------
describe('Bug 26: Absolute reminder trigger uses DTSTART, not Date.now()', () => {
  it('calculates reminder minutes from DTSTART, not current time', () => {
    // Create an event with an absolute TRIGGER (ICAL.Time) that fires
    // 30 minutes BEFORE the event starts.
    // DTSTART: 2025-06-15T14:00:00Z
    // TRIGGER: 2025-06-15T13:30:00Z  (30 min before start)
    // Note: ical.js requires TRIGGER;VALUE=DATE-TIME for absolute triggers
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:absolute-trigger-test',
      'SUMMARY:Reminder Test',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER;VALUE=DATE-TIME:20250615T133000Z',
      'DESCRIPTION:Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.reminders).toBeDefined()
    expect(event.reminders!.length).toBe(1)
    // Should be 30 minutes before start
    expect(event.reminders![0].minutesBefore).toBe(30)
  })

  it('calculates reminder minutes correctly when trigger is 15 min before', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:absolute-trigger-15',
      'SUMMARY:15min Reminder',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER;VALUE=DATE-TIME:20250615T134500Z',
      'DESCRIPTION:Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.reminders).toBeDefined()
    expect(event.reminders![0].minutesBefore).toBe(15)
  })

  it('still parses string-based duration triggers correctly', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:duration-trigger',
      'SUMMARY:Duration Trigger',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT30M',
      'DESCRIPTION:Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.reminders).toBeDefined()
    expect(event.reminders![0].minutesBefore).toBe(30)
  })

  it('handles absolute trigger that fires after event start gracefully', () => {
    // Trigger 30 min AFTER the event start (unusual but possible)
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:absolute-trigger-after',
      'SUMMARY:After Start',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER;VALUE=DATE-TIME:20250615T143000Z',
      'DESCRIPTION:Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const vevent = createVevent(iCalStr)
    const event = icalEventToCalendarEvent(vevent, 'cal-1')

    expect(event.reminders).toBeDefined()
    // Math.abs makes it positive: 30 minutes
    expect(event.reminders![0].minutesBefore).toBe(30)
  })
})

// ---------------------------------------------------------------------------
// Bug 27: All-day DTEND rollover broken for December/January
// ---------------------------------------------------------------------------
describe('Bug 27: All-day DTEND rollover', () => {
  it('rolls over from December 31 to January 1 of next year', () => {
    const event: CalendarEvent = {
      id: 'dec31-test',
      calendarId: 'cal-1',
      title: 'Year End',
      start: '2025-12-31',
      end: '2025-12-31',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      // DTEND should be 2026-01-01 (exclusive end per iCal spec)
      expect(dtendValue.year).toBe(2026)
      expect(dtendValue.month).toBe(1)
      expect(dtendValue.day).toBe(1)
    }
  })

  it('rolls over from January 31 to February 1', () => {
    const event: CalendarEvent = {
      id: 'jan31-test',
      calendarId: 'cal-1',
      title: 'Jan End',
      start: '2025-01-31',
      end: '2025-01-31',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2025)
      expect(dtendValue.month).toBe(2)
      expect(dtendValue.day).toBe(1)
    }
  })

  it('rolls over from February 28 to March 1 in non-leap year', () => {
    const event: CalendarEvent = {
      id: 'feb28-test',
      calendarId: 'cal-1',
      title: 'Feb End',
      start: '2025-02-28',
      end: '2025-02-28',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2025)
      expect(dtendValue.month).toBe(3)
      expect(dtendValue.day).toBe(1)
    }
  })

  it('rolls over from February 29 to March 1 in leap year', () => {
    const event: CalendarEvent = {
      id: 'feb29-test',
      calendarId: 'cal-1',
      title: 'Leap Day',
      start: '2024-02-29',
      end: '2024-02-29',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2024)
      expect(dtendValue.month).toBe(3)
      expect(dtendValue.day).toBe(1)
    }
  })

  it('rolls over from February 28 to February 29 in leap year', () => {
    const event: CalendarEvent = {
      id: 'feb28-leap',
      calendarId: 'cal-1',
      title: 'Feb 28 in Leap Year',
      start: '2024-02-28',
      end: '2024-02-28',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2024)
      expect(dtendValue.month).toBe(2)
      expect(dtendValue.day).toBe(29)
    }
  })

  it('rolls over from March 31 to April 1', () => {
    const event: CalendarEvent = {
      id: 'mar31-test',
      calendarId: 'cal-1',
      title: 'Mar End',
      start: '2025-03-31',
      end: '2025-03-31',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2025)
      expect(dtendValue.month).toBe(4)
      expect(dtendValue.day).toBe(1)
    }
  })

  it('handles month with 30 days correctly (April 30)', () => {
    const event: CalendarEvent = {
      id: 'apr30-test',
      calendarId: 'cal-1',
      title: 'Apr End',
      start: '2025-04-30',
      end: '2025-04-30',
      isAllDay: true,
    }

    const vevent = calendarEventToIcalComponent(event)
    const dtendProp = vevent.getFirstProperty('dtend')
    const dtendValue = dtendProp?.getFirstValue()

    expect(dtendValue).toBeInstanceOf(ICAL.Time)
    if (dtendValue instanceof ICAL.Time) {
      expect(dtendValue.year).toBe(2025)
      expect(dtendValue.month).toBe(5)
      expect(dtendValue.day).toBe(1)
    }
  })
})

// ---------------------------------------------------------------------------
// Group B: rrule round-trip for BYMONTHDAY, BYMONTH, BYSETPOS, positional BYDAY
// ---------------------------------------------------------------------------
describe('rrule round-trip for new BY* parts', () => {
  it('parses BYMONTHDAY', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:bymonthday-test',
      'SUMMARY:Month day test',
      'DTSTART:20250315T100000Z',
      'DTEND:20250315T110000Z',
      'RRULE:FREQ=MONTHLY;BYMONTHDAY=15',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.recurrence?.byMonthDay).toEqual([15])
  })

  it('parses BYMONTH', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:bymonth-test',
      'SUMMARY:Yearly in March',
      'DTSTART:20250315T100000Z',
      'DTEND:20250315T110000Z',
      'RRULE:FREQ=YEARLY;BYMONTH=3',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.recurrence?.byMonth).toEqual([3])
  })

  it('parses BYDAY with positional prefix into byWeekday+byDayOrdinals (not bySetPos)', () => {
    // R2.4 — Per-BYDAY ordinals now live in byDayOrdinals, NOT bySetPos.
    // bySetPos is reserved for the standalone BYSETPOS rule part.
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:second-tue',
      'SUMMARY:Second Tuesday',
      'DTSTART:20250311T100000Z',
      'DTEND:20250311T110000Z',
      'RRULE:FREQ=MONTHLY;BYDAY=2TU',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.recurrence?.byWeekday).toEqual([2])
    expect(event.recurrence?.byDayOrdinals).toEqual([2])
    expect(event.recurrence?.bySetPos).toBeUndefined()
  })

  it('does not emit fake bySetPos=0 for plain BYDAY', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:plain-monday',
      'SUMMARY:Every Monday',
      'DTSTART:20250303T100000Z',
      'DTEND:20250303T110000Z',
      'RRULE:FREQ=WEEKLY;BYDAY=MO',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.recurrence?.byWeekday).toEqual([1])
    expect(event.recurrence?.bySetPos).toBeUndefined()
  })

  it('parses standalone BYSETPOS', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:setpos-standalone',
      'SUMMARY:Last weekday',
      'DTSTART:20250331T100000Z',
      'DTEND:20250331T110000Z',
      'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.recurrence?.bySetPos).toEqual([-1])
  })

  it('serializes byMonthDay to BYMONTHDAY', () => {
    const event: CalendarEvent = {
      id: 'serial-bymonthday',
      calendarId: 'cal-1',
      title: '15th of the month',
      start: '2025-03-15T10:00:00Z',
      end: '2025-03-15T11:00:00Z',
      isAllDay: false,
      recurrence: { frequency: 'monthly', interval: 1, byMonthDay: [15] },
    }
    const vevent = calendarEventToIcalComponent(event)
    const rrule = vevent.getFirstProperty('rrule')?.getFirstValue() as ICAL.Recur
    expect(rrule).toBeDefined()
    expect(rrule.getComponent('BYMONTHDAY')).toEqual([15])
  })

  it('serializes byMonth to BYMONTH', () => {
    const event: CalendarEvent = {
      id: 'serial-bymonth',
      calendarId: 'cal-1',
      title: 'Every March',
      start: '2025-03-15T10:00:00Z',
      end: '2025-03-15T11:00:00Z',
      isAllDay: false,
      recurrence: { frequency: 'yearly', interval: 1, byMonth: [3] },
    }
    const vevent = calendarEventToIcalComponent(event)
    const rrule = vevent.getFirstProperty('rrule')?.getFirstValue() as ICAL.Recur
    expect(rrule.getComponent('BYMONTH')).toEqual([3])
  })
})

// ---------------------------------------------------------------------------
// Issue 84: birthday/anniversary contact marker must survive CalDAV round-trip
// ---------------------------------------------------------------------------
describe('Issue 84: VEVENT URL round-trip', () => {
  it('parses URL off a VEVENT', () => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:birthday-1',
      'SUMMARY:Birthday',
      'DTSTART;VALUE=DATE:20250615',
      'DTEND;VALUE=DATE:20250616',
      'URL:calino:contact:abc-123',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const event = icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1')
    expect(event.url).toBe('calino:contact:abc-123')
  })

  it('serializes URL onto a VEVENT', () => {
    const event: CalendarEvent = {
      id: 'birthday-2',
      calendarId: 'cal-1',
      title: "Ada's birthday",
      start: '2025-06-15T00:00:00',
      end: '2025-06-15T00:00:00',
      isAllDay: true,
      url: 'calino:contact:abc-123',
    }
    const vevent = calendarEventToIcalComponent(event)
    expect(vevent.getFirstProperty('url')?.getFirstValue()).toBe('calino:contact:abc-123')
  })

  it('omits URL when the event has none', () => {
    const event: CalendarEvent = {
      id: 'plain-1',
      calendarId: 'cal-1',
      title: 'Plain',
      start: '2025-06-15T10:00:00Z',
      end: '2025-06-15T11:00:00Z',
      isAllDay: false,
    }
    expect(calendarEventToIcalComponent(event).getFirstProperty('url')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// "At time of event" reminders (minutesBefore: 0)
// ---------------------------------------------------------------------------
describe('zero-minute reminder round-trip', () => {
  // Zero is a real reminder option ("At time of event"), not an absence. The
  // read path used to treat it as one and drop the alarm, so such a reminder
  // was written to the server, then silently disappeared on the next sync.
  const eventWithReminder = (minutesBefore: number): CalendarEvent => ({
    id: 'evt-0',
    calendarId: 'cal-1',
    title: 'Standup',
    start: '2025-06-15T14:00:00.000Z',
    end: '2025-06-15T15:00:00.000Z',
    isAllDay: false,
    reminders: [{ id: 'r1', minutesBefore, method: 'popup' }],
  })

  const parseTrigger = (trigger: string): CalendarEvent['reminders'] => {
    const iCalStr = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:zero-trigger',
      'SUMMARY:Standup',
      'DTSTART:20250615T140000Z',
      'DTEND:20250615T150000Z',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      trigger.startsWith('-P') || trigger.startsWith('P')
        ? `TRIGGER:${trigger}`
        : `TRIGGER;VALUE=DATE-TIME:${trigger}`,
      'DESCRIPTION:Reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    return icalEventToCalendarEvent(createVevent(iCalStr), 'cal-1').reminders
  }

  it('parses -PT0M as a reminder at the time of the event', () => {
    const reminders = parseTrigger('-PT0M')
    expect(reminders).toHaveLength(1)
    expect(reminders![0].minutesBefore).toBe(0)
  })

  it('parses an absolute trigger equal to DTSTART as zero', () => {
    const reminders = parseTrigger('20250615T140000Z')
    expect(reminders).toHaveLength(1)
    expect(reminders![0].minutesBefore).toBe(0)
  })

  it('survives a full serialize → parse round-trip', () => {
    const comp = calendarEventToIcalComponent(eventWithReminder(0))
    const reparsed = icalEventToCalendarEvent(
      createVevent(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${comp.toString()}\r\nEND:VCALENDAR`),
      'cal-1'
    )
    expect(reparsed.reminders).toHaveLength(1)
    expect(reparsed.reminders![0].minutesBefore).toBe(0)
  })

  it('leaves non-zero reminders alone', () => {
    expect(parseTrigger('-PT15M')![0].minutesBefore).toBe(15)
  })
})

// ---------------------------------------------------------------------------
// Issue 116: journal DTSTART is a floating date
// ---------------------------------------------------------------------------
describe('Issue 116: VJOURNAL DTSTART is a floating date', () => {
  const entry: CalendarEvent = {
    id: 'journal-116',
    calendarId: 'cal-1',
    title: 'Debug Journal',
    start: '2026-08-12',
    end: '2026-08-12',
    isAllDay: true,
    type: 'journal',
  }

  it('writes entry.start verbatim, without a timezone shift', () => {
    // The serializer must not reinterpret the day. This pins the layer: #116 was
    // the *caller* passing a UTC-derived "today", so a future fix applied here
    // instead would be wrong and this test would catch it.
    const ics = new ICAL.Component(['vcalendar', [], []])
    ics.addSubcomponent(calendarEventToIcalVjournal(entry))

    expect(ics.toString()).toContain('DTSTART;VALUE=DATE:20260812')
  })

  it('round-trips the date back unchanged', () => {
    const vjournal = calendarEventToIcalVjournal(entry)
    const parsed = icalVjournalToCalendarEvent(vjournal, 'cal-1')

    expect(parsed.start).toBe('2026-08-12')
  })
})

// ---------------------------------------------------------------------------
// CATEGORIES is a multi-value property (RFC 5545 §3.8.1.2)
//
// `getFirstProperty('categories').getFirstValue()` returned only the first
// value of the first line, so `CATEGORIES:Work,Personal,Urgent` parsed as
// ['Work'] and the other two were destroyed on the next save.
// ---------------------------------------------------------------------------
describe('CATEGORIES multi-value parsing', () => {
  const CATS = 'CATEGORIES:Work,Personal,Urgent'

  function vtodoFrom(body: string): ICAL.Component {
    const comp = new ICAL.Component(ICAL.parse(body))
    return comp.getAllSubcomponents('vtodo')[0]
  }

  function vjournalFrom(body: string): ICAL.Component {
    const comp = new ICAL.Component(ICAL.parse(body))
    return comp.getAllSubcomponents('vjournal')[0]
  }

  it('reads every category from a VEVENT', () => {
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-event',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        'SUMMARY:Categorised',
        CATS,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    expect(icalEventToCalendarEvent(vevent, 'cal-1').categories).toEqual([
      'Work',
      'Personal',
      'Urgent',
    ])
  })

  it('reads every category from a VTODO', () => {
    const vtodo = vtodoFrom(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTODO',
        'UID:cat-task',
        'SUMMARY:Categorised task',
        CATS,
        'END:VTODO',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    expect(icalVtodoToCalendarEvent(vtodo, 'cal-1').categories).toEqual([
      'Work',
      'Personal',
      'Urgent',
    ])
  })

  it('reads every category from a VJOURNAL', () => {
    const vjournal = vjournalFrom(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VJOURNAL',
        'UID:cat-journal',
        'DTSTART;VALUE=DATE:20260615',
        'SUMMARY:Categorised entry',
        CATS,
        'END:VJOURNAL',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    expect(icalVjournalToCalendarEvent(vjournal, 'cal-1').categories).toEqual([
      'Work',
      'Personal',
      'Urgent',
    ])
  })

  it('merges multiple CATEGORIES lines, dedupes, and trims', () => {
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-multi',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        'CATEGORIES:Work, Personal',
        'CATEGORIES:Urgent,Work',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    // First-seen order preserved; the repeated 'Work' collapses to one tag.
    expect(icalEventToCalendarEvent(vevent, 'cal-1').categories).toEqual([
      'Work',
      'Personal',
      'Urgent',
    ])
  })

  it('yields no categories when the property is absent', () => {
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-none',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    expect(icalEventToCalendarEvent(vevent, 'cal-1').categories).toBeUndefined()
  })

  it('round-trips every category back out on save', () => {
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-roundtrip',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        CATS,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    const parsed = icalEventToCalendarEvent(vevent, 'cal-1')
    const out = calendarEventToIcalComponent(parsed).toString()

    expect(out).toContain('CATEGORIES:Work,Personal,Urgent')
  })

  it('keeps an escaped comma inside one category', () => {
    // RFC 5545 §3.3.11: `R\, D` is the single category "R, D". ical.js has
    // already split the list on unescaped commas and unescaped each value.
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-escaped',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        'CATEGORIES:R\\, D,Work',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    const parsed = icalEventToCalendarEvent(vevent, 'cal-1')
    expect(parsed.categories).toEqual(['R, D', 'Work'])
    expect(calendarEventToIcalComponent(parsed).toString()).toContain('CATEGORIES:R\\, D,Work')
  })

  it('round-trips a category with a comma written by Calino', () => {
    const vevent = createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:cat-escaped-rt',
        'DTSTART:20260615T100000Z',
        'DTEND:20260615T110000Z',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )
    const event = { ...icalEventToCalendarEvent(vevent, 'cal-1'), categories: ['R, D', 'Work'] }

    const out = calendarEventToIcalComponent(event).toString()
    const reparsed = icalEventToCalendarEvent(
      createVevent(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${out}\r\nEND:VCALENDAR`),
      'cal-1'
    )
    expect(reparsed.categories).toEqual(['R, D', 'Work'])
  })
})

// ---------------------------------------------------------------------------
// Patch mode: calendarEventToIcalComponent(event, existing)
//
// Calino models a subset of RFC 5545. Rebuilding a VEVENT from scratch on every
// save destroyed everything outside that subset. Patching an existing component
// writes only what Calino owns and leaves the rest byte-identical.
// ---------------------------------------------------------------------------
describe('calendarEventToIcalComponent patch mode', () => {
  const RICH = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Other Client//EN',
    'BEGIN:VEVENT',
    'UID:rich-1',
    'DTSTAMP:20260101T120000Z',
    'DTSTART:20260310T100000Z',
    'DTEND:20260310T120000Z',
    'SUMMARY:Original title',
    'DESCRIPTION:Original body',
    'GEO:52.52;13.405',
    'CLASS:CONFIDENTIAL',
    'PRIORITY:2',
    'RESOURCES:Projector,Whiteboard',
    'COMMENT:A comment nobody should lose',
    'CONTACT:Jane Doe',
    'RELATED-TO;RELTYPE=PARENT:parent-uid-99',
    'X-ALT-DESC;FMTTYPE=text/html:<html>rich body</html>',
    'X-MOZ-LASTACK:20260101T120000Z',
    'X-CUSTOM-FLAG:keepme',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

  /** Every property Calino has no field for; none may change on a save. */
  const UNMODELLED = [
    'geo',
    'class',
    'priority',
    'resources',
    'comment',
    'contact',
    'related-to',
    'x-alt-desc',
    'x-moz-lastack',
    'x-custom-flag',
  ]

  function patch(ics: string, mutate: (e: CalendarEvent) => CalendarEvent = (e) => e) {
    const vevent = createVevent(ics)
    const before = new Map(
      vevent.getAllProperties().map((p) => [p.name, p.toICALString()] as const)
    )
    const parsed = icalEventToCalendarEvent(vevent, 'cal-1')
    const patched = calendarEventToIcalComponent(mutate(parsed), vevent)
    return { patched, before }
  }

  it('preserves every unmodelled property byte-for-byte', () => {
    const { patched, before } = patch(RICH, (e) => ({ ...e, title: 'Renamed' }))

    for (const name of UNMODELLED) {
      const prop = patched.getFirstProperty(name)
      expect(prop, `${name} was dropped`).toBeTruthy()
      expect(prop!.toICALString(), `${name} was rewritten`).toBe(before.get(name))
    }
    expect(patched.getFirstPropertyValue('summary')).toBe('Renamed')
  })

  it('does not duplicate properties that are written by appending', () => {
    const { patched } = patch(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:series-1',
        'DTSTART:20260310T100000Z',
        'DTEND:20260310T110000Z',
        'RRULE:FREQ=DAILY;COUNT=5',
        'EXDATE:20260312T100000Z',
        'ATTACH;FMTTYPE=text/plain:https://example.com/a.txt',
        'X-APPLE-TRAVEL-DURATION:PT15M',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

    expect(patched.getAllProperties('rrule')).toHaveLength(1)
    expect(patched.getAllProperties('exdate')).toHaveLength(1)
    expect(patched.getAllProperties('attach')).toHaveLength(1)
    expect(patched.getAllProperties('x-apple-travel-duration')).toHaveLength(1)
  })

  it('removes a property the user cleared', () => {
    const { patched } = patch(RICH, (e) => ({ ...e, description: undefined }))

    expect(patched.getFirstProperty('description')).toBeFalsy()
    // ...without taking the unmodelled neighbours with it.
    expect(patched.getFirstProperty('x-custom-flag')).toBeTruthy()
  })

  it('drops a stale TZID when the event no longer has a zone', () => {
    const { patched } = patch(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:zoned-1',
        'DTSTART;TZID=Europe/Berlin:20260310T100000',
        'DTEND;TZID=Europe/Berlin:20260310T110000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
      (e) => ({ ...e, timezone: undefined })
    )

    expect(patched.getFirstProperty('dtstart')?.getParameter('tzid')).toBeFalsy()
    expect(patched.getFirstProperty('dtend')?.getParameter('tzid')).toBeFalsy()
  })

  it.each([
    ['timed', 'DTSTART:20260310T100000Z', 'DURATION:PT1H'],
    ['all-day', 'DTSTART;VALUE=DATE:20260310', 'DURATION:P1D'],
  ])('replaces DURATION with DTEND when patching a %s event', (_kind, start, duration) => {
    const { patched } = patch(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:duration-series',
        start,
        duration,
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'SUMMARY:Duration series',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
      (event) => ({ ...event, title: 'Edited duration series' })
    )

    expect(patched.getFirstProperty('dtend')).toBeTruthy()
    expect(patched.getAllProperties('duration')).toHaveLength(0)
    expect(patched.getFirstPropertyValue('rrule')).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// VALARM reconciliation — the alarm details Calino cannot model must survive a
// save, or an EMAIL alarm loses the ATTENDEE it is invalid without and a
// RELATED=END trigger silently moves.
// ---------------------------------------------------------------------------
describe('VALARM reconciliation in patch mode', () => {
  const WITH_ALARMS = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:alarmed-1',
    'DTSTART:20260310T100000Z',
    'DTEND:20260310T120000Z',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Alarm text',
    'TRIGGER;RELATED=END:-PT15M',
    'REPEAT:3',
    'DURATION:PT5M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

  function patchAlarms(ics: string, mutate: (e: CalendarEvent) => CalendarEvent) {
    const vevent = createVevent(ics)
    const parsed = icalEventToCalendarEvent(vevent, 'cal-1')
    return calendarEventToIcalComponent(mutate(parsed), vevent)
  }

  it('leaves an untouched alarm completely alone', () => {
    const before = createVevent(WITH_ALARMS).getAllSubcomponents('valarm')[0].toString()
    // Edit something else entirely.
    const patched = patchAlarms(WITH_ALARMS, (e) => ({ ...e, title: 'Renamed' }))
    const alarms = patched.getAllSubcomponents('valarm')

    expect(alarms).toHaveLength(1)
    expect(alarms[0].toString()).toBe(before)
    // The pieces that a rebuild destroyed:
    expect(alarms[0].getFirstProperty('trigger')?.getParameter('related')).toBe('END')
    expect(alarms[0].getFirstPropertyValue('repeat')).toBe(3)
    expect(alarms[0].getFirstPropertyValue('description')).toBe('Alarm text')
  })

  it('rewrites only ACTION and TRIGGER when the reminder changed', () => {
    const patched = patchAlarms(WITH_ALARMS, (e) => ({
      ...e,
      reminders: [{ id: 'r1', minutesBefore: 30, method: 'popup' }],
    }))
    const alarm = patched.getAllSubcomponents('valarm')[0]

    expect(alarm.getFirstPropertyValue('trigger')?.toString()).toBe('-PT30M')
    // A start-relative trigger must not keep an END relation, or it moves.
    expect(alarm.getFirstProperty('trigger')?.getParameter('related')).toBeFalsy()
    // Unmodelled alarm detail is still preserved through the edit.
    expect(alarm.getFirstPropertyValue('description')).toBe('Alarm text')
    expect(alarm.getFirstPropertyValue('repeat')).toBe(3)
  })

  it('removes an alarm the user deleted', () => {
    const patched = patchAlarms(WITH_ALARMS, (e) => ({ ...e, reminders: [] }))
    expect(patched.getAllSubcomponents('valarm')).toHaveLength(0)
  })

  it('never touches an alarm whose trigger Calino cannot parse', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:exotic-1',
      'DTSTART:20260310T100000Z',
      'DTEND:20260310T110000Z',
      'BEGIN:VALARM',
      'ACTION:NONE',
      'X-WR-ALARMUID:exotic',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const before = createVevent(ics).getAllSubcomponents('valarm')[0].toString()

    // An unparseable alarm is invisible to `reminders`, so adding one must not
    // be mistaken for "the existing alarm changed".
    const patched = patchAlarms(ics, (e) => ({
      ...e,
      reminders: [{ id: 'r1', minutesBefore: 10, method: 'popup' }],
    }))
    const alarms = patched.getAllSubcomponents('valarm')

    expect(alarms).toHaveLength(2)
    expect(alarms.some((a) => a.toString() === before)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// PR 146: VTODO status/percent must be self-consistent on write
//
// EventModal writes `completed` without touching taskStatus/percentComplete, so
// a toggle there leaves the three contradicting each other. Serializing the
// stale fields wrote an .ics that re-parsed to the OPPOSITE state, and the task
// visibly reverted on the next refresh.
// ---------------------------------------------------------------------------
describe('PR 146: VTODO completion serialization', () => {
  function roundTrip(task: Partial<CalendarEvent>): CalendarEvent {
    const vtodo = new ICAL.Component('vtodo')
    vtodo.updatePropertyWithValue('uid', 'pr146')
    vtodo.updatePropertyWithValue('dtstamp', ICAL.Time.now())
    calendarEventToIcalVtodo(
      {
        id: 'pr146',
        uid: 'pr146',
        title: 'probe',
        type: 'task',
        start: '2026-09-08T10:00:00',
        end: '2026-09-08T11:00:00',
        calendarId: 'c1',
        isAllDay: false,
        ...task,
      } as CalendarEvent,
      vtodo
    )
    // Re-parse exactly what would be stored on the server.
    const cal = new ICAL.Component(['vcalendar', [], []])
    cal.addSubcomponent(vtodo)
    const reparsed = new ICAL.Component(ICAL.parse(cal.toString()))
    return icalVtodoToCalendarEvent(reparsed.getFirstSubcomponent('vtodo')!, 'c1')
  }

  it('marking complete survives a round-trip despite a stale NEEDS-ACTION/0', () => {
    const back = roundTrip({ completed: true, taskStatus: 'NEEDS-ACTION', percentComplete: 0 })
    expect(back.completed).toBe(true)
    expect(back.taskStatus).toBe('COMPLETED')
  })

  it('un-completing survives a round-trip despite a stale COMPLETED/100', () => {
    const back = roundTrip({
      completed: false,
      taskStatus: 'COMPLETED',
      percentComplete: 100,
      completedAt: '2026-09-01T10:00:00Z',
    })
    expect(back.completed).toBe(false)
    expect(back.taskStatus).toBe('NEEDS-ACTION')
  })

  it('keeps a genuine IN-PROCESS status and its percentage', () => {
    const back = roundTrip({ completed: false, taskStatus: 'IN-PROCESS', percentComplete: 40 })
    expect(back.taskStatus).toBe('IN-PROCESS')
    expect(back.percentComplete).toBe(40)
    expect(back.completed).toBe(false)
  })

  it('clamps an IN-PROCESS percentage below the 100 that means done', () => {
    const back = roundTrip({ completed: false, taskStatus: 'IN-PROCESS', percentComplete: 100 })
    expect(back.completed).toBe(false)
    expect(back.percentComplete).toBeLessThan(100)
  })

  it('keeps cancellation distinct even when stale completion metadata is present', () => {
    const back = roundTrip({
      completed: true,
      taskStatus: 'CANCELLED',
      percentComplete: 100,
      completedAt: '2026-03-01T10:00:00Z',
    })
    expect(back.completed).toBe(false)
    expect(back.completedAt).toBeUndefined()
    expect(back.percentComplete).toBeUndefined()
    expect(back.taskStatus).toBe('CANCELLED')
  })
})

// ---------------------------------------------------------------------------
// RFC 7986 COLOR (issue #205): Nextcloud writes a CSS3 color name per event.
// ---------------------------------------------------------------------------
describe('event COLOR property', () => {
  const vevent = (extra: string[]) =>
    createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:color-test',
        'SUMMARY:Colored',
        'DTSTART:20250615T140000Z',
        'DTEND:20250615T150000Z',
        ...extra,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

  it('maps a CSS3 color name to the event color', () => {
    expect(icalEventToCalendarEvent(vevent(['COLOR:dodgerblue']), 'cal').color).toBe('#1e90ff')
  })

  it('maps a hex value', () => {
    expect(icalEventToCalendarEvent(vevent(['COLOR:#FF6347']), 'cal').color).toBe('#ff6347')
  })

  it('leaves color unset when COLOR is absent or unrecognised', () => {
    expect(icalEventToCalendarEvent(vevent([]), 'cal').color).toBeUndefined()
    expect(icalEventToCalendarEvent(vevent(['COLOR:nonsense']), 'cal').color).toBeUndefined()
  })

  it('keeps the COLOR line when the event is edited', () => {
    const comp = vevent(['COLOR:tomato'])
    const event = icalEventToCalendarEvent(comp, 'cal')
    const out = calendarEventToIcalComponent({ ...event, title: 'Renamed' }, comp)
    expect(out.getFirstPropertyValue('color')).toBe('tomato')
  })
})

// ---------------------------------------------------------------------------
// Issue 227: iOS writes travel time with an explicit VALUE=DURATION
// ---------------------------------------------------------------------------
describe('Issue 227: X-APPLE-TRAVEL-DURATION;VALUE=DURATION', () => {
  const vevent = (travelLine: string): string =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Apple Inc.//iOS 18//EN',
      'BEGIN:VEVENT',
      'UID:travel-1',
      'DTSTAMP:20260101T000000Z',
      'DTSTART:20260601T100000Z',
      'DTEND:20260601T110000Z',
      'SUMMARY:Dentist',
      travelLine,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

  it('parses the typed duration ical.js produces for VALUE=DURATION', () => {
    const comp = createVevent(vevent('X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT30M'))
    expect(parseAppleTravelDuration(comp)).toBe(30)
  })

  it('still parses a bare string value', () => {
    const comp = createVevent(vevent('X-APPLE-TRAVEL-DURATION:PT1H'))
    expect(parseAppleTravelDuration(comp)).toBe(60)
  })

  it('does not throw when converting the whole event', () => {
    const comp = createVevent(vevent('X-APPLE-TRAVEL-DURATION;VALUE=DURATION:PT30M'))
    expect(() => icalEventToCalendarEvent(comp, 'cal-1')).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// DTEND in another zone than DTSTART: a flight, written that way by airlines,
// Google Calendar, Apple Calendar and KDE Itinerary.
// ---------------------------------------------------------------------------
describe('DTEND with its own TZID', () => {
  const flight = (dtstart: string, dtend: string, timezones: string[] = []): ICAL.Component =>
    createVevent(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        ...timezones,
        'BEGIN:VEVENT',
        'UID:flight-1',
        'DTSTAMP:20260101T000000Z',
        `DTSTART;TZID=${dtstart}`,
        `DTEND;TZID=${dtend}`,
        'SUMMARY:Flight',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
    )

  const fixedOffset = (tzid: string, offset: string): string[] => [
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    'DTSTART:20010101T000000',
    `TZOFFSETFROM:${offset}`,
    `TZOFFSETTO:${offset}`,
    'END:STANDARD',
    'END:VTIMEZONE',
  ]

  it('reads the end as a wall clock in the zone of the start', () => {
    const event = icalEventToCalendarEvent(
      flight('Europe/Berlin:20260504T221500', 'America/New_York:20260505T012500'),
      'cal-1'
    )
    expect(event.timezone).toBe('Europe/Berlin')
    expect(event.start).toBe('2026-05-04T22:15:00')
    // 01:25 in New York is 07:25 in Berlin: a flight of 9 h 10 min, not 3 h 10 min.
    expect(event.end).toBe('2026-05-05T07:25:00')
  })

  it('keeps the end after the start when the local arrival time is earlier', () => {
    const event = icalEventToCalendarEvent(
      flight('Asia/Tokyo:20260708T170000', 'America/Los_Angeles:20260708T100000'),
      'cal-1'
    )
    expect(event.end).toBe('2026-07-09T02:00:00')
  })

  it('understands Windows zone names', () => {
    const event = icalEventToCalendarEvent(
      flight('Pacific Standard Time:20260304T201500', 'Eastern Standard Time:20260305T043000'),
      'cal-1'
    )
    expect(event.end).toBe('2026-03-05T01:30:00')
  })

  it('uses the VTIMEZONE of the file for zones only the file defines', () => {
    const event = icalEventToCalendarEvent(
      flight('GMT+0200:20241005T100000', 'GMT-0400:20241005T115500', [
        ...fixedOffset('GMT+0200', '+0200'),
        ...fixedOffset('GMT-0400', '-0400'),
      ]),
      'cal-1'
    )
    expect(event.end).toBe('2024-10-05T17:55:00')
  })

  it('leaves the wall clock alone when a zone is unknown', () => {
    const event = icalEventToCalendarEvent(
      flight('Europe/Berlin:20260504T221500', 'Nowhere/Unknown:20260504T234500'),
      'cal-1'
    )
    expect(event.end).toBe('2026-05-04T23:45:00')
  })

  it('writes the same arrival back after an edit', () => {
    const vevent = flight('Europe/Berlin:20260504T221500', 'America/New_York:20260505T012500')
    const event = icalEventToCalendarEvent(vevent, 'cal-1')
    const out = calendarEventToIcalComponent({ ...event, title: 'LH400' }, vevent).toString()
    expect(out).toContain('DTSTART;TZID=Europe/Berlin:20260504T221500')
    expect(out).toContain('DTEND;TZID=Europe/Berlin:20260505T072500')
  })
})

// ---------------------------------------------------------------------------
// Issue 256: a recurring VTODO with only DUE;TZID (Tasks.org via DAVx5) has no
// DTSTART, so DUE is the only carrier of the zone. The DTSTART written as the
// recurrence anchor must keep it, or the server reads it as UTC and rejects
// the PUT ("DUE must occur after DTSTART").
// ---------------------------------------------------------------------------
describe('Issue 256: DUE-only recurring VTODO keeps its TZID on the synthesized DTSTART', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:DAVx5/4.5.21-ose ical4j/4.3.0 (org.tasks)',
    'BEGIN:VTODO',
    'DTSTAMP:20261105T124417Z',
    'UID:4295177671402792109',
    'SUMMARY:Test',
    'DUE;TZID=Europe/Brussels:20261105T134501',
    'STATUS:NEEDS-ACTION',
    'RRULE:FREQ=DAILY;INTERVAL=1',
    'END:VTODO',
    'END:VCALENDAR',
  ].join('\r\n')

  it('reads the zone from DUE and writes DTSTART with the same TZID and wall clock', () => {
    const vtodo = new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent('vtodo')!
    const task = icalVtodoToCalendarEvent(vtodo, 'c1')
    expect(task.timezone).toBe('Europe/Brussels')
    const out = calendarEventToIcalVtodo(task, vtodo).toString()
    expect(out).toContain('DTSTART;TZID=Europe/Brussels:20261105T134501')
    expect(out).toContain('DUE;TZID=Europe/Brussels:20261105T134501')
  })

  it('drops the old TZID when the task is rewritten as a floating wall clock', () => {
    const vtodo = new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent('vtodo')!
    const task = icalVtodoToCalendarEvent(vtodo, 'c1')
    const out = calendarEventToIcalVtodo(
      {
        ...task,
        timezone: undefined,
        start: '2026-11-05T21:00:00',
        dueDate: '2026-11-05T21:00:00',
      },
      vtodo
    ).toString()
    // ical.js's updatePropertyWithValue keeps the property's parameters; the
    // old TZID must be removed or clients read 21:00 as 21:00 Brussels.
    expect(out).toContain('DUE:20261105T210000')
    expect(out).not.toContain('TZID=')
  })

  it('still takes the zone from DTSTART when both are present', () => {
    const both = ics.replace(
      'DUE;TZID=Europe/Brussels:20261105T134501',
      'DTSTART;TZID=America/New_York:20261105T070000\r\nDUE;TZID=Europe/Brussels:20261105T134501'
    )
    const vtodo = new ICAL.Component(ICAL.parse(both)).getFirstSubcomponent('vtodo')!
    expect(icalVtodoToCalendarEvent(vtodo, 'c1').timezone).toBe('America/New_York')
  })
})

// VTODO due-time alarms: other CalDAV clients schedule notifications only from
// a VALARM, so a task created in Calino needs one too.
// ---------------------------------------------------------------------------
describe('VTODO due-time VALARM', () => {
  function task(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
    return {
      id: 'vtodo-alarm-1',
      uid: 'vtodo-alarm-1',
      title: 'Task with a due time',
      type: 'task',
      calendarId: 'cal-1',
      start: '2026-11-17T16:30:00',
      end: '2026-11-17T16:30:00',
      dueDate: '2026-11-17T16:30:00',
      isAllDay: false,
      timezone: 'Europe/Berlin',
      ...overrides,
    } as CalendarEvent
  }

  function serialize(overrides: Partial<CalendarEvent> = {}, existing?: ICAL.Component) {
    const vtodo = existing ?? new ICAL.Component('vtodo')
    calendarEventToIcalVtodo(task(overrides), vtodo)
    return vtodo
  }

  function existingVtodo(alarmLines: string[]): ICAL.Component {
    const cal = new ICAL.Component(
      ICAL.parse(
        [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VTODO',
          'UID:vtodo-alarm-1',
          'DUE;TZID=Europe/Berlin:20261117T163000',
          ...alarmLines,
          'END:VTODO',
          'END:VCALENDAR',
        ].join('\r\n')
      )
    )
    return cal.getFirstSubcomponent('vtodo')!
  }

  it('adds a relative DUE-anchored DISPLAY alarm for a new timed task', () => {
    const vtodo = serialize()
    const alarms = vtodo.getAllSubcomponents('valarm')

    expect(alarms).toHaveLength(1)
    expect(alarms[0].getFirstPropertyValue('action')).toBe('DISPLAY')
    expect(alarms[0].getFirstPropertyValue('description')).toBe('Reminder')

    const trigger = alarms[0].getFirstProperty('trigger')
    expect(trigger?.getFirstValue()).toBeInstanceOf(ICAL.Duration)
    expect(trigger?.toICALString()).toBe('TRIGGER;RELATED=END:PT0S')
    expect(vtodo.toString()).toContain('TRIGGER;RELATED=END:PT0S')
  })

  it('does not add an alarm to a date-only task', () => {
    const vtodo = serialize({ isAllDay: true, dueDate: '2026-11-17' })
    expect(vtodo.getAllSubcomponents('valarm')).toHaveLength(0)
    expect(vtodo.toString()).toContain('DUE;VALUE=DATE:20261117')
  })

  it('does not add an alarm to a completed task', () => {
    const vtodo = serialize({ completed: true })
    expect(vtodo.getAllSubcomponents('valarm')).toHaveLength(0)
  })

  it('adds a DUE-anchored alarm to a recurring task', () => {
    const vtodo = serialize({ rruleString: 'FREQ=DAILY' })
    const alarms = vtodo.getAllSubcomponents('valarm')
    expect(alarms).toHaveLength(1)
    expect(alarms[0].getFirstProperty('trigger')?.toICALString()).toBe('TRIGGER;RELATED=END:PT0S')
  })

  it('shifts an existing absolute alarm when DUE moves', () => {
    // 14:30Z is one hour before the old 16:30 Berlin due time.
    const vtodo = existingVtodo([
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Reminder',
      'TRIGGER;VALUE=DATE-TIME:20261117T143000Z',
      'END:VALARM',
    ])

    serialize({ dueDate: '2026-11-17T17:30:00' }, vtodo)

    const alarms = vtodo.getAllSubcomponents('valarm')
    expect(alarms).toHaveLength(1)
    const trigger = alarms[0].getFirstProperty('trigger')
    expect((trigger?.getFirstValue() as ICAL.Time).toJSDate().toISOString()).toBe(
      '2026-11-17T15:30:00.000Z'
    )
  })

  it('leaves a relative alarm alone when DUE moves', () => {
    const vtodo = existingVtodo([
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Reminder',
      'TRIGGER:-PT30M',
      'END:VALARM',
    ])

    serialize({ dueDate: '2026-11-17T17:30:00' }, vtodo)

    const alarms = vtodo.getAllSubcomponents('valarm')
    expect(alarms).toHaveLength(1)
    expect(alarms[0].toString()).toContain('TRIGGER:-PT30M')
  })

  it('does not rewrite an existing alarm when DUE is unchanged', () => {
    const vtodo = existingVtodo([
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Reminder',
      'TRIGGER;VALUE=DATE-TIME:20261117T143000Z',
      'END:VALARM',
    ])
    const before = vtodo.getAllSubcomponents('valarm')[0].toString()

    serialize({}, vtodo)

    expect(vtodo.getAllSubcomponents('valarm')).toHaveLength(1)
    expect(vtodo.getAllSubcomponents('valarm')[0].toString()).toBe(before)
  })

  it.each(['TRIGGER;VALUE=DATE-TIME:20261117T143000Z', 'TRIGGER;RELATED=END:-PT15M'])(
    'keeps a Calino alarm that was retimed elsewhere: %s',
    (line) => {
      const vtodo = existingVtodo([
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:Reminder',
        'X-CALINO-DUE-ALARM:TRUE',
        line,
        'END:VALARM',
      ])

      serialize({}, vtodo)

      const alarms = vtodo.getAllSubcomponents('valarm')
      expect(alarms).toHaveLength(1)
      expect(alarms[0].getFirstProperty('trigger')?.toICALString()).toBe(line)
    }
  )

  it('migrates an older Calino absolute alarm to the relative DUE trigger', () => {
    const vtodo = existingVtodo([
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Reminder',
      'X-CALINO-DUE-ALARM:TRUE',
      'TRIGGER;VALUE=DATE-TIME:20261117T153000Z',
      'END:VALARM',
    ])

    serialize({}, vtodo)

    const alarms = vtodo.getAllSubcomponents('valarm')
    expect(alarms).toHaveLength(1)
    expect(alarms[0].getFirstProperty('trigger')?.toICALString()).toBe('TRIGGER;RELATED=END:PT0S')
    expect(alarms[0].toString()).toContain('X-CALINO-DUE-ALARM:TRUE')
    expect(alarms[0].toString()).not.toContain('VALUE=DATE-TIME')
  })
})

describe('Calino due-alarm lifecycle', () => {
  const task = {
    id: 'managed-alarm',
    uid: 'managed-alarm',
    calendarId: 'cal-1',
    type: 'task',
    title: 'Managed alarm',
    start: '2027-03-27T16:30:00',
    end: '2027-03-27T16:30:00',
    dueDate: '2027-03-27T16:30:00',
    timezone: 'Europe/Copenhagen',
    isAllDay: false,
  } as CalendarEvent

  it.each([
    { dueDate: undefined },
    { completed: true },
    { taskStatus: 'CANCELLED' as const },
    { recurrenceId: '2027-03-27T16:30:00' },
    { isAllDay: true, dueDate: '2027-03-27' },
  ])('removes only its own alarm when no longer eligible: %j', (changes) => {
    const todo = calendarEventToIcalVtodo(task)
    expect(todo.getAllSubcomponents('valarm')).toHaveLength(1)
    expect(todo.toString()).toContain('X-CALINO-DUE-ALARM:TRUE')
    const imported = new ICAL.Component('valarm')
    imported.updatePropertyWithValue('action', 'DISPLAY')
    imported.updatePropertyWithValue('description', 'External reminder')
    imported.addPropertyWithValue('trigger', ICAL.Duration.fromString('-PT30M'))
    todo.addSubcomponent(imported)
    const before = imported.toString()
    calendarEventToIcalVtodo({ ...task, ...changes }, todo)
    expect(todo.getAllSubcomponents('valarm')).toEqual([imported])
    expect(imported.toString()).toBe(before)
  })

  it('keeps its alarm when the task becomes recurring', () => {
    const todo = calendarEventToIcalVtodo(task)
    calendarEventToIcalVtodo({ ...task, rruleString: 'FREQ=DAILY' }, todo)
    const alarms = todo.getAllSubcomponents('valarm')
    expect(alarms).toHaveLength(1)
    expect(alarms[0].getFirstProperty('trigger')?.toICALString()).toBe('TRIGGER;RELATED=END:PT0S')
  })

  it('matches the written DUE when the input already carries an offset', () => {
    const todo = calendarEventToIcalVtodo({ ...task, dueDate: '2027-03-27T16:30:00+02:00' })
    expect(todo.toString()).toContain('DUE;TZID=Europe/Copenhagen:20270327T153000')
    expect(todo.toString()).toContain('TRIGGER;RELATED=END:PT0S')
    expect(todo.toString()).not.toContain('VALUE=DATE-TIME')
  })

  it('restores one alarm when an undated task becomes timed again', () => {
    const todo = calendarEventToIcalVtodo(task)
    calendarEventToIcalVtodo({ ...task, dueDate: undefined }, todo)
    expect(todo.getAllSubcomponents('valarm')).toHaveLength(0)
    calendarEventToIcalVtodo(task, todo)
    calendarEventToIcalVtodo(task, todo)
    expect(todo.getAllSubcomponents('valarm')).toHaveLength(1)
  })

  it.each([
    ['2027-03-27T16:30:00', '2027-03-28T16:30:00'],
    ['2027-10-30T16:30:00', '2027-10-31T16:30:00'],
  ])('keeps the relative DUE trigger across DST: %s to %s', (previous, next) => {
    const todo = calendarEventToIcalVtodo({ ...task, dueDate: previous })
    calendarEventToIcalVtodo({ ...task, dueDate: next }, todo)
    expect(todo.getAllSubcomponents('valarm')).toHaveLength(1)
    expect(todo.toString()).toContain('TRIGGER;RELATED=END:PT0S')
    expect(todo.toString()).not.toContain('VALUE=DATE-TIME')
  })

  it.each([
    ['2027-03-27T16:30:00', '2027-03-28T16:30:00', '20270328T133000Z'],
    ['2027-10-30T16:30:00', '2027-10-31T16:30:00', '20271031T143000Z'],
  ])(
    'shifts an imported absolute alarm by elapsed time across DST: %s to %s',
    (previous, next, expected) => {
      const todo = calendarEventToIcalVtodo({ ...task, dueDate: previous })
      // Replace the generated alarm with an external absolute one (no Calino marker).
      for (const alarm of todo.getAllSubcomponents('valarm')) todo.removeSubcomponent(alarm)
      const imported = new ICAL.Component('valarm')
      imported.updatePropertyWithValue('action', 'DISPLAY')
      imported.updatePropertyWithValue('description', 'Imported')
      imported.addPropertyWithValue(
        'trigger',
        ICAL.Time.fromJSDate(new Date('2027-03-27T14:30:00Z'), true)
      )
      if (previous !== '2027-03-27T16:30:00') {
        imported.updatePropertyWithValue(
          'trigger',
          ICAL.Time.fromJSDate(new Date('2027-10-30T13:30:00Z'), true)
        )
      }
      todo.addSubcomponent(imported)

      calendarEventToIcalVtodo({ ...task, dueDate: next }, todo)
      expect(todo.toString()).toContain(`TRIGGER;VALUE=DATE-TIME:${expected}`)
    }
  )
})
