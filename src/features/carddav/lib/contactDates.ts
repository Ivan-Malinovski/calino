/**
 * Date-only helpers for contact birthdays / anniversaries.
 *
 * The vCard BDAY value is a calendar DATE (RFC 6350 §6.2.5) with no time or
 * zone. Parsing it with `new Date('YYYY-MM-DD')` is a trap: JavaScript reads
 * that string as UTC midnight, so `.getMonth()` / `.getDate()` in a
 * timezone west of UTC shift the date back a day (2000-01-01 becomes
 * December 31). All arithmetic here must therefore construct the Date from
 * explicit local parts.
 */

export interface ContactDate {
  year?: number
  month: number
  /** Absent when only the month is known. */
  day?: number
}

/**
 * Split a stored contact date into its known parts. Accepts `YYYY-MM-DD` and
 * the RFC 6350 reduced-accuracy forms `--MM-DD`, `--MM` and `YYYY-MM`, with or
 * without the optional dashes where the RFC allows that.
 */
export function parseContactDate(value: string): ContactDate | null {
  const text = value.trim()
  const match =
    /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text) ??
    /^--()(\d{2})(?:-?(\d{2}))?$/.exec(text) ??
    /^(\d{4})-(\d{2})$/.exec(text)
  if (!match) return null
  const [, year, month, day] = match
  return {
    ...(year ? { year: Number(year) } : {}),
    month: Number(month),
    ...(day ? { day: Number(day) } : {}),
  }
}

/** Whether the date omits its year, in extended or compact vCard form. */
export function isYearless(value: string): boolean {
  const parts = parseContactDate(value)
  return parts !== null && parts.year === undefined
}

/**
 * Parse a contact date locally. A missing year reads as leap year 2000 and a
 * missing day as the 1st.
 */
export function parseDateOnly(value: string): Date | null {
  const parts = parseContactDate(value)
  if (!parts) return null
  return new Date(parts.year ?? 2000, parts.month - 1, parts.day ?? 1)
}

/**
 * Whole years elapsed since the birthday, as of `today` (default: now). NaN when
 * that cannot be known: no year, or no day during the birth month itself.
 */
export function getAge(birthday: string, today: Date = new Date()): number {
  const parts = parseContactDate(birthday)
  if (parts?.year === undefined) return NaN
  const monthDiff = today.getMonth() - (parts.month - 1)
  if (parts.day === undefined && monthDiff === 0) return NaN
  let age = today.getFullYear() - parts.year
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < (parts.day ?? 1))) {
    age--
  }
  return age
}

/** Days until the next occurrence of the month/day, as of `today`. */
export function daysUntilNext(date: string, today: Date = new Date()): number {
  const birthDate = parseDateOnly(date)
  if (!birthDate) return NaN
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const thisYear = new Date(today.getFullYear(), birthDate.getMonth(), birthDate.getDate())
  if (thisYear < startOfToday) {
    thisYear.setFullYear(today.getFullYear() + 1)
  }
  return Math.ceil((thisYear.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24))
}
