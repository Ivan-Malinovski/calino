/**
 * Word-order overrides for display date patterns.
 *
 * date-fns localizes month and weekday *names* but keeps the pattern's word
 * order, so the English pattern `'MMMM yyyy'` renders as "十一月 2026" in
 * Chinese, where a reader expects "2026年11月". Each entry below maps one
 * exact display pattern to a replacement for one language.
 *
 * Only *display* patterns belong here. A pattern with no entry — and every
 * language without an entry — formats exactly as before, so storage patterns
 * (`'yyyy-MM-dd'`, `'HH:mm'`, ICS fields, map keys) are never reordered.
 */
import { currentLanguage } from '@/lib/i18n'
import type { Language } from '@/types'

const ZH_PATTERNS: Readonly<Record<string, string>> = {
  // Month and year: year first.
  'MMMM yyyy': 'yyyy年M月',
  'MMM yyyy': 'yyyy年M月',

  // A month on its own is numeric in Chinese calendar UI ("11月", not "十一月").
  MMMM: 'M月',
  MMM: 'M月',

  // Month and day: no space, one 日 suffix.
  'MMMM d': 'M月d日',
  'MMM d': 'M月d日',
  'd MMM': 'M月d日',
  'MMMM d, yyyy': 'yyyy年M月d日',
  'MMM d, yyyy': 'yyyy年M月d日',
  'd MMM yyyy': 'yyyy年M月d日',

  // Date and weekday: the date reads first, the weekday trails it.
  'EEE MMM d': 'M月d日 EEE',
  'EEE d MMM': 'M月d日 EEE',
  'EEE, MMM d': 'M月d日 EEE',
  'EEE, d MMM': 'M月d日 EEE',
  'EEE, MMMM d': 'M月d日 EEEE',
  'EEEE, MMMM d': 'M月d日 EEEE',
  'EEEE d MMMM': 'M月d日 EEEE',
  'EEEE, MMMM d, yyyy': 'yyyy年M月d日 EEEE',
  'EEEE, d MMMM yyyy': 'yyyy年M月d日 EEEE',
  'EEE, d MMM yyyy': 'yyyy年M月d日 EEE',

  // Date and time: same day order, and a 12-hour clock puts 上午/下午 first.
  'MMM d, yyyy HH:mm': 'yyyy年M月d日 HH:mm',
  'MMM d, yyyy h:mm a': 'yyyy年M月d日 ah:mm',
  'd MMM yyyy, HH:mm': 'yyyy年M月d日 HH:mm',
  'd MMM yyyy, h:mm a': 'yyyy年M月d日 ah:mm',
  'EEE, d MMM yyyy, HH:mm': 'yyyy年M月d日 EEE HH:mm',
  'EEE, MMM d · h:mm a': 'M月d日 EEE · ah:mm',

  // Time only.
  'h:mm a': 'ah:mm',
  'h a': 'ah',
}

const KO_PATTERNS: Readonly<Record<string, string>> = {
  // Month and year: year first with Korean units and a space.
  'MMMM yyyy': 'yyyy년 M월',
  'MMM yyyy': 'yyyy년 M월',

  // Standalone month keeps its 월 unit ("12월").
  MMMM: 'M월',
  MMM: 'M월',

  // Month and day: Korean units with spaces.
  'MMMM d': 'M월 d일',
  'MMM d': 'M월 d일',
  'd MMM': 'M월 d일',
  'MMMM d, yyyy': 'yyyy년 M월 d일',
  'MMM d, yyyy': 'yyyy년 M월 d일',
  'd MMM yyyy': 'yyyy년 M월 d일',

  // Date and weekday: date first, weekday trailing.
  'EEE MMM d': 'M월 d일 EEE',
  'EEE d MMM': 'M월 d일 EEE',
  'EEE, MMM d': 'M월 d일 EEE',
  'EEE, d MMM': 'M월 d일 EEE',
  'EEE, MMMM d': 'M월 d일 EEEE',
  'EEEE, MMMM d': 'M월 d일 EEEE',
  'EEEE d MMMM': 'M월 d일 EEEE',
  'EEEE, MMMM d, yyyy': 'yyyy년 M월 d일 EEEE',
  'EEEE, d MMMM yyyy': 'yyyy년 M월 d일 EEEE',
  'EEE, d MMM yyyy': 'yyyy년 M월 d일 EEE',

  // Date and time: same day order, and a 12-hour clock puts 오전/오후 first.
  'MMM d, yyyy HH:mm': 'yyyy년 M월 d일 HH:mm',
  'MMM d, yyyy h:mm a': 'yyyy년 M월 d일 a h:mm',
  'd MMM yyyy, HH:mm': 'yyyy년 M월 d일 HH:mm',
  'd MMM yyyy, h:mm a': 'yyyy년 M월 d일 a h:mm',
  'EEE, d MMM yyyy, HH:mm': 'yyyy년 M월 d일 EEE HH:mm',
  'EEE, MMM d · h:mm a': 'M월 d일 EEE · a h:mm',

  // Time only: Korean puts 오전/오후 first and includes the 시 unit on hour labels.
  'h:mm a': 'a h:mm',
  'h a': 'a h시',
}

const PATTERN_OVERRIDES: Partial<Record<Language, Readonly<Record<string, string>>>> = {
  ko: KO_PATTERNS,
  zh: ZH_PATTERNS,
  de: {
    'd MMM yyyy': 'PPP',
    'MMM d, yyyy': 'PPP',
    'MMMM d, yyyy': 'PPP',
    'EEEE, MMMM d, yyyy': 'PPPP',
    'EEEE, d MMMM yyyy': 'PPPP',
    'EEE, d MMM yyyy': 'EEE, d. MMM yyyy',
    'MMM d': 'd. MMM',
    'd MMM': 'd. MMM',
    'MMMM d': 'd. MMMM',
    'EEE, MMM d': 'EEE, d. MMM',
    'EEEE, MMMM d': 'EEEE, d. MMMM',
  },
}

/**
 * The pattern to actually format with, in the active UI language.
 *
 * Returns `pattern` unchanged unless that language has an ordering of its own
 * for it.
 */
export function localizeDisplayPattern(pattern: string): string {
  return PATTERN_OVERRIDES[currentLanguage()]?.[pattern] ?? pattern
}

const YEAR_SUFFIXES: Partial<Record<Language, string>> = {
  ko: '년',
  zh: '年',
}

const DAY_RANGE_END_PATTERNS: Partial<Record<Language, string>> = {
  ko: 'd일',
  zh: 'd日',
}

/**
 * True when the active language writes the year before the month.
 *
 * Some headings are two separate elements (a large month, a small year) so
 * they can be styled apart; in those languages the pair has to be flipped.
 */
export function yearComesFirst(): boolean {
  return currentLanguage() in YEAR_SUFFIXES
}

/**
 * Format a standalone year heading for the active language, appending its
 * localised year unit when that language expects one (e.g. `"2026年"` in zh).
 */
export function formatYearHeading(year: string): string {
  const suffix = YEAR_SUFFIXES[currentLanguage()]
  return suffix ? `${year}${suffix}` : year
}

/**
 * The pattern for the end of a range that spans one month: "Nov 2 – 8" reads
 * fine in English, but languages with a day unit keep it at the end of the
 * range (e.g. `"11月2日 – 8日"` in zh).
 */
export function dayRangeEndPattern(): string {
  return DAY_RANGE_END_PATTERNS[currentLanguage()] ?? 'd'
}
