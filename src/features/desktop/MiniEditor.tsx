// Runs in the popup, so no store or app imports.
import { ChevronLeft, X } from 'lucide-react'
import { useState, type JSX } from 'react'
import type { EditorModel, EditorValues, Scope } from './miniBridge'
import styles from './MiniCalendar.module.css'

export interface Form {
  id: string
  values: EditorValues
  scope: Scope
}

const day = (value: string): number => Date.parse(`${value}T00:00:00Z`)
const minutes = (value: string): number => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))

// Moving the start moves the end with it, so the length stays.
function move(values: EditorValues, change: Partial<EditorValues>): EditorValues {
  const next = { ...values, ...change }
  if (!values.endDate) return next
  let end = day(values.endDate)
  if (change.date && values.date) end += day(change.date) - day(values.date)
  if (change.time && values.time && values.endTime) {
    let total = minutes(values.endTime) + minutes(change.time) - minutes(values.time)
    end += Math.floor(total / 1440) * 86400000
    total = ((total % 1440) + 1440) % 1440
    next.endTime = [Math.floor(total / 60), total % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':')
  }
  if ((change.date || change.time) && !Number.isNaN(end))
    next.endDate = new Date(end).toISOString().slice(0, 10)
  return next
}

export function MiniEditor({
  editor,
  form,
  labels: l,
  busy,
  message,
  onChange,
  onSave,
  onDelete,
  onCancel,
  onClose,
}: {
  editor: EditorModel
  form: Form
  labels: Record<string, string>
  busy: boolean
  message: string
  onChange: (form: Form) => void
  onSave: () => void
  onDelete: () => void
  onCancel: () => void
  onClose: () => void
}): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const { values, scope } = form
  const { task, readOnly } = editor
  // Editing the whole series keeps its own dates.
  const fixedDates = editor.recurring && scope === 'all'
  const set = (change: Partial<EditorValues>): void =>
    onChange({ ...form, values: move(values, change) })
  const input = (
    name: keyof EditorValues,
    type: 'date' | 'time',
    label: string,
    disabled = false
  ): JSX.Element => (
    <input
      type={type}
      aria-label={label}
      value={values[name]}
      disabled={readOnly || busy || disabled}
      onChange={(e) => set({ [name]: e.target.value })}
    />
  )
  return (
    <form
      className={styles.editor}
      aria-label={editor.heading}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !readOnly) onSave()
      }}
    >
      <header>
        <button type="button" aria-label={l.back} onClick={onCancel}>
          <ChevronLeft size={17} />
        </button>
        <strong>{editor.heading}</strong>
        <button type="button" aria-label={l.close} onClick={onClose}>
          <X size={17} />
        </button>
      </header>
      <div className={styles.fields}>
        <input
          autoFocus
          aria-label={l.title}
          placeholder={l.title}
          value={values.title}
          disabled={readOnly || busy}
          onChange={(e) => set({ title: e.target.value })}
        />
        <label>
          <span>{task ? l.dueDate : l.start}</span>
          {input('date', 'date', task ? l.dueDate : l.start, fixedDates)}
          {input('time', 'time', task ? l.dueTime : l.startTime)}
        </label>
        {!task && (
          <label>
            <span>{l.end}</span>
            {input('endDate', 'date', l.end, fixedDates)}
            {input('endTime', 'time', l.endTime)}
          </label>
        )}
        <input
          aria-label={l.location}
          placeholder={l.location}
          value={values.location}
          disabled={readOnly || busy}
          onChange={(e) => set({ location: e.target.value })}
        />
        <textarea
          aria-label={l.description}
          placeholder={l.description}
          value={values.description}
          disabled={readOnly || busy}
          rows={4}
          onChange={(e) => set({ description: e.target.value })}
        />
        {readOnly && <p>{l.readOnly}</p>}
        {editor.recurring && !readOnly && (
          // Radios rather than a select, whose native menu would take focus
          // from the window and hide it.
          <fieldset disabled={busy}>
            <legend>{l.applyTo}</legend>
            {(['this', 'future', 'all'] as const).map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="scope"
                  checked={scope === option}
                  onChange={() => onChange({ ...form, scope: option })}
                />
                {l[option]}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <div role="alert">{message}</div>
      {!readOnly && (
        <footer>
          <button
            type="button"
            className={styles.danger}
            disabled={busy}
            onClick={() => (confirming ? onDelete() : setConfirming(true))}
          >
            {confirming ? l.confirmDelete : l.delete}
          </button>
          <button type="button" onClick={onCancel}>
            {l.cancel}
          </button>
          <button className={styles.primary} disabled={busy || !values.title.trim()}>
            {l.save}
          </button>
        </footer>
      )}
    </form>
  )
}
