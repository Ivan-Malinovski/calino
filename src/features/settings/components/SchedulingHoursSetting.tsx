import { useEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { formatWeekdayLong, formatWeekdayShort, addDays } from '@/lib/datetime'
import { useSettingsStore } from '@/store/settingsStore'
import { validHours, type HoursRange } from '@/lib/schedulingHours'
import styles from './Settings.module.css'
import css from './SchedulingHoursSetting.module.css'

function Hours({
  label,
  value,
  onChange,
}: {
  label: string
  value: HoursRange
  onChange: (value: HoursRange) => void
}): JSX.Element {
  const { t } = useTranslation(['settings', 'calendar'])
  // Keep incomplete edits local. Other views always receive a usable window.
  const [draft, setDraft] = useState<HoursRange | null>(null)
  const range = draft ?? value
  function change(next: HoursRange) {
    if (!validHours(next)) {
      setDraft(next)
      return
    }
    setDraft(null)
    onChange(next)
  }
  return (
    <fieldset className={css.range}>
      <legend>{label}</legend>
      <div className={css.controls}>
        <input
          type="time"
          aria-label={t('calendar:modals.eventForm.startTime')}
          value={range.start}
          disabled={value.allDay}
          aria-invalid={!!draft}
          onChange={(e) => change({ ...range, start: e.target.value })}
        />
        <span>–</span>
        <input
          type="time"
          aria-label={t('calendar:modals.eventForm.endTime')}
          value={range.end}
          disabled={value.allDay}
          aria-invalid={!!draft}
          onChange={(e) => change({ ...range, end: e.target.value })}
        />
        <label>
          <input
            type="checkbox"
            checked={value.allDay}
            onChange={(e) => change({ ...value, allDay: e.target.checked })}
          />
          {t('calendar:modals.eventForm.allDay')}
        </label>
      </div>
      {draft && (
        <div role="alert" className={css.error}>
          {t('calendar.schedulingHours.invalid')}
        </div>
      )}
    </fieldset>
  )
}

export function SchedulingHoursSetting(): JSX.Element {
  const { t } = useTranslation('settings')
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (location.hash === '#scheduling-hours') row.current?.scrollIntoView({ block: 'center' })
  }, [])
  const hours = useSettingsStore((s) => s.schedulingHours)
  const update = useSettingsStore((s) => s.updateSettings)
  const first = useSettingsStore((s) => s.firstDayOfWeek)
  return (
    <div
      ref={row}
      className={`${styles.row} ${css.setting}`}
      data-component="setting-row"
      data-setting="scheduling-hours"
    >
      <div className={styles.rowInfo}>
        <div className={styles.rowLabel}>{t('calendar.schedulingHours.label')}</div>
        <div className={styles.rowDesc}>{t('calendar.schedulingHours.desc')}</div>
      </div>
      <div className={css.days}>
        {Array.from({ length: 7 }, (_, i) => {
          const day = (first + i) % 7
          const key = addDays('2024-01-07', day) // A Sunday, then the remaining weekdays.
          const enabled = !hours.excludedDays.includes(day)
          return (
            <button
              type="button"
              key={day}
              aria-label={formatWeekdayLong(key)}
              aria-pressed={enabled}
              onClick={() =>
                update({
                  schedulingHours: {
                    ...hours,
                    excludedDays: enabled
                      ? [...hours.excludedDays, day]
                      : hours.excludedDays.filter((d) => d !== day),
                  },
                })
              }
            >
              {formatWeekdayShort(key)}
            </button>
          )
        })}
      </div>
      <div className={css.ranges}>
        {(['weekdays', 'weekends'] as const).map((group) => (
          <Hours
            key={group}
            label={t(`calendar.schedulingHours.${group}`)}
            value={hours[group]}
            onChange={(next) => update({ schedulingHours: { ...hours, [group]: next } })}
          />
        ))}
      </div>
    </div>
  )
}
