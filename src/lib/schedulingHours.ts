export interface HoursRange {
  start: string
  end: string
  allDay: boolean
}

export interface SchedulingHours {
  weekdays: HoursRange
  weekends: HoursRange
  /** Sunday = 0, independent of the calendar's first displayed day. */
  excludedDays: number[]
}

export const DEFAULT_SCHEDULING_HOURS: SchedulingHours = {
  weekdays: { start: '09:00', end: '18:00', allDay: false },
  weekends: { start: '09:00', end: '18:00', allDay: false },
  excludedDays: [],
}

const clock = /^([01]\d|2[0-3]):[0-5]\d$/
export function validHours({ start, end }: HoursRange): boolean {
  return clock.test(start) && clock.test(end) && start < end
}

// Both local storage and settings from another device can contain a partial preference.
export function normalizeSchedulingHours(value?: Partial<SchedulingHours> | null): SchedulingHours {
  const range = (hours?: HoursRange) =>
    hours && validHours(hours)
      ? { start: hours.start, end: hours.end, allDay: hours.allDay === true }
      : DEFAULT_SCHEDULING_HOURS.weekdays
  return {
    weekdays: range(value?.weekdays),
    weekends: range(value?.weekends),
    excludedDays: Array.isArray(value?.excludedDays)
      ? value.excludedDays.filter((day) => Number.isInteger(day) && day >= 0 && day < 7)
      : [],
  }
}
