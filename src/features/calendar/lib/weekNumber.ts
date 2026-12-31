import { addDays, getISOWeek } from 'date-fns'

/** Thursday identifies the ISO week that contains most of a seven-day row. */
export function isoWeekForRow(firstDay: Date): number {
  const daysToThursday = (4 - firstDay.getDay() + 7) % 7
  return getISOWeek(addDays(firstDay, daysToThursday))
}
