import type { JSX } from 'react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDisplayDate } from '@/lib/datetime'
import { parseContactDate } from '../lib/contactDates'
import styles from './ContactFormModal.module.css'

interface ContactDateInputProps {
  label: string
  name: 'birthday' | 'anniversary'
  value: string | null
  onChange: (value: string | null) => void
}

interface Draft {
  month: string
  day: string
  year: string
}

const pad = (part: string): string => part.padStart(2, '0')

function toDraft(value: string | null): Draft {
  const parts = value ? parseContactDate(value) : null
  return {
    month: parts ? String(parts.month) : '',
    day: parts?.day ? String(parts.day) : '',
    year: parts?.year === undefined ? '' : String(parts.year).padStart(4, '0'),
  }
}

/**
 * An incomplete draft (no month, or a short year) still produces a string, so
 * that saving can refuse it instead of silently dropping what was typed.
 */
function toValue({ month, day, year }: Draft): string | null {
  if (!month) return year || null
  const tail = day ? `${pad(month)}-${pad(day)}` : pad(month)
  return year ? `${year}-${tail}` : `--${tail}`
}

/** A date whose year and day are both optional, which a native date picker cannot express. */
export function ContactDateInput({
  label,
  name,
  value,
  onChange,
}: ContactDateInputProps): JSX.Element {
  const { t } = useTranslation('contacts')
  const labelId = useId()
  const [draft, setDraft] = useState(() => toDraft(value))
  const [emitted, setEmitted] = useState(value)

  // Follow a value set from outside, such as the form opening another contact.
  if (value !== emitted) {
    setEmitted(value)
    setDraft(toDraft(value))
  }

  const daysIn = (month: string, year: string): number =>
    month ? new Date(year.length === 4 ? Number(year) : 2000, Number(month), 0).getDate() : 31

  const change = (patch: Partial<Draft>): void => {
    const next = { ...draft, ...patch }
    if (!next.month) next.day = ''
    else if (Number(next.day) > daysIn(next.month, next.year)) {
      next.day = String(daysIn(next.month, next.year))
    }
    const nextValue = toValue(next)
    setDraft(next)
    setEmitted(nextValue)
    onChange(nextValue)
  }

  return (
    <div className={styles.section} role="group" aria-labelledby={labelId} data-component={name}>
      <span className={styles.label} id={labelId}>
        {label}
      </span>
      <div className={styles.dateParts}>
        <select
          className={styles.select}
          aria-label={t('form.dateMonth')}
          value={draft.month}
          onChange={(e) => change({ month: e.target.value })}
        >
          <option value="">{t('form.dateMonth')}</option>
          {Array.from({ length: 12 }, (_, month) => (
            <option key={month} value={String(month + 1)}>
              {formatDisplayDate(new Date(2000, month, 1), 'LLLL')}
            </option>
          ))}
        </select>
        <select
          className={styles.select}
          aria-label={t('form.dateDay')}
          value={draft.day}
          disabled={!draft.month}
          onChange={(e) => change({ day: e.target.value })}
        >
          <option value="">{t('form.dateDay')}</option>
          {Array.from({ length: daysIn(draft.month, draft.year) }, (_, day) => (
            <option key={day} value={String(day + 1)}>
              {day + 1}
            </option>
          ))}
        </select>
        <input
          className={styles.input}
          type="text"
          inputMode="numeric"
          maxLength={4}
          aria-label={t('form.dateYear')}
          placeholder={t('form.dateYearUnknown')}
          value={draft.year}
          onChange={(e) => change({ year: e.target.value.replace(/\D/g, '') })}
        />
      </div>
    </div>
  )
}
