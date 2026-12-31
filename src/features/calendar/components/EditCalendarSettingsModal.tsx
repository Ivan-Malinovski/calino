import type { JSX } from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { useCalendarStore } from '@/store/calendarStore'
import { useModalDismiss } from '@/hooks/useModalDismiss'
import styles from './AddCalendarModal.module.css'

interface EditCalendarSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  calendarId: string
}

export function EditCalendarSettingsModal({
  isOpen,
  onClose,
  calendarId,
}: EditCalendarSettingsModalProps): JSX.Element | null {
  const { t } = useTranslation(['calendar', 'settings', 'common'])
  const calendar = useCalendarStore((state) => state.calendars.find((c) => c.id === calendarId))
  const updateCalendar = useCalendarStore((state) => state.updateCalendar)
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalDismiss(dialogRef, isOpen && !!calendar, onClose)

  if (!isOpen || !calendar) return null

  return createPortal(
    <div
      className={styles.modal}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={styles.modalContent}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-settings-title"
      >
        <div className={styles.modalHeader}>
          <h2 id="calendar-settings-title" className={styles.modalTitle}>
            {t('views.sidebar.calendarSettings')} — {calendar.name}
          </h2>
          <button
            type="button"
            className={styles.modalClose}
            onClick={onClose}
            aria-label={t('common:actions.close')}
          >
            ✕
          </button>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.muteRow}>
            <input
              type="checkbox"
              aria-describedby="rolling-completion-description"
              checked={calendar.taskCompletionMode === 'rolling'}
              onChange={(event) =>
                updateCalendar(calendar.id, {
                  taskCompletionMode: event.target.checked ? 'rolling' : 'override',
                })
              }
            />
            <span className={styles.formLabel}>{t('settings:rollingTaskCompletion.label')}</span>
          </label>
          <div className={styles.formHint}>
            <span id="rolling-completion-description">
              {t('settings:rollingTaskCompletion.desc')}
            </span>{' '}
            <a
              href="https://github.com/Ivan-Malinovski/calino/blob/main/docs/RECURRING_TASKS.md"
              target="_blank"
              rel="noreferrer"
            >
              {t('settings:rollingTaskCompletion.learnMore')}
            </a>
          </div>
        </div>

        <div className={styles.modalFooter}>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonDone}`}
            onClick={onClose}
          >
            {t('common:actions.done')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
