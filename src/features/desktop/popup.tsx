// Intentionally no app bootstrap or store imports: the main webview owns sync.
import { ChevronLeft, ChevronRight, Expand, Plus, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { send, type Model } from './miniBridge'
import { invoke } from './tauri'
import { MiniEditor, type Form } from './MiniEditor'
import styles from './MiniCalendar.module.css'
const exit = (hide: boolean): void => {
  void invoke?.('exit_mini', { hide })
}
export function Popup(): JSX.Element | null {
  const [model, update] = useState<Model>()
  const [draft, setDraft] = useState('')
  const [form, setForm] = useState<Form>()
  const editing = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const receive = (e: Event) => {
      const data = (e as CustomEvent<Model | { saved: string }>).detail
      if ('saved' in data) setDraft((old) => (old === data.saved ? '' : old))
      else {
        editing.current = !!data.editor
        // Kept across hiding the window, dropped once the editor is closed.
        if (!data.editor) setForm(undefined)
        update(data)
      }
    }
    const visible = (e: Event) => {
      if ((e as CustomEvent<boolean>).detail) {
        send({ type: 'ready' })
        input.current?.focus()
      } else update(undefined)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (editing.current) send({ type: 'cancel' })
      else exit(true)
    }
    window.addEventListener('calino-message', receive)
    window.addEventListener('calino-mini', visible)
    window.addEventListener('keydown', escape)
    send({ type: 'ready' })
    return () => {
      window.removeEventListener('calino-message', receive)
      window.removeEventListener('calino-mini', visible)
      window.removeEventListener('keydown', escape)
    }
  }, [])
  if (!model) return null
  const { labels: l, editor } = model
  if (editor) {
    const current =
      form?.id === editor.id
        ? form
        : { id: editor.id, values: editor.values, scope: 'this' as const }
    return (
      <div
        role="dialog"
        style={model.theme as CSSProperties}
        aria-label={l.mini}
        className={styles.mini}
        data-native-frame={model.effect?.windows || undefined}
      >
        <MiniEditor
          key={editor.id}
          editor={editor}
          form={current}
          labels={l}
          busy={model.busy}
          message={model.message}
          onChange={setForm}
          onSave={() =>
            send({ type: 'update', id: editor.id, values: current.values, scope: current.scope })
          }
          onDelete={() => send({ type: 'delete', id: editor.id, scope: current.scope })}
          onCancel={() => send({ type: 'cancel' })}
          onClose={() => exit(true)}
        />
      </div>
    )
  }
  return (
    <div
      role="dialog"
      style={model.theme as CSSProperties}
      aria-label={l.mini}
      className={styles.mini}
      data-window-material={model.effect?.material}
      data-native-frame={model.effect?.windows || undefined}
      data-dark={model.effect?.dark || undefined}
    >
      <header>
        <strong>{model.month}</strong>
        <button aria-label={l.previous} onClick={() => send({ type: 'previous' })}>
          <ChevronLeft size={17} />
        </button>
        <button onClick={() => send({ type: 'today' })}>{l.today}</button>
        <button aria-label={l.next} onClick={() => send({ type: 'next' })}>
          <ChevronRight size={17} />
        </button>
        <button aria-label={l.expand} onClick={() => exit(false)}>
          <Expand size={16} />
        </button>
        <button aria-label={l.close} onClick={() => exit(true)}>
          <X size={17} />
        </button>
      </header>
      <form
        className={styles.add}
        onSubmit={(e) => {
          e.preventDefault()
          if (!model.busy && draft.trim()) send({ type: 'save', value: draft })
        }}
      >
        <input
          ref={input}
          autoFocus
          value={draft}
          disabled={model.busy}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={l.input}
          placeholder={l.input}
        />
        <button disabled={model.busy || !draft.trim()} aria-label={l.input}>
          <Plus size={17} />
        </button>
      </form>
      <div className={styles.status}>
        <div role="status">{model.message}</div>
        {model.added && (
          <button onClick={() => send({ type: 'edit', value: model.added! })}>{l.edit}</button>
        )}
      </div>
      <div className={styles.month} data-week-numbers={model.weekNumbers ? true : undefined}>
        {model.weekNumbers && <small aria-hidden="true" />}
        {model.weekdays.map((day, i) => (
          <small key={i}>{day}</small>
        ))}
        {model.days.map((d, index) => {
          const week = index % 7 === 0 ? model.weekNumbers?.[index / 7] : undefined
          return (
            <Fragment key={d.id}>
              {week && (
                <div
                  className={styles.weekNumber}
                  data-component="mini-week-number"
                  title={week.label}
                  role="note"
                  aria-label={week.label}
                >
                  {week.number}
                </div>
              )}
              <button
                aria-label={d.id}
                aria-pressed={model.date === d.id}
                style={{ opacity: d.muted ? 0.5 : 1 }}
                onClick={() => send({ type: 'select', value: d.id })}
              >
                {d.number}
                <span>
                  {d.colors.map((c, i) => (
                    <i key={i} style={{ background: c }} />
                  ))}
                </span>
              </button>
            </Fragment>
          )
        })}
      </div>
      <h3>{model.heading}</h3>
      <div className={styles.agenda} data-component="mini-agenda">
        {model.agenda.map((item) => (
          <div key={item.id}>
            {item.heading && <h3>{item.heading}</h3>}
            <p style={{ borderInlineStart: `3px solid ${item.color ?? 'var(--accent)'}` }}>
              <button onClick={() => send({ type: 'edit', value: item.id })}>
                {item.time && <time>{item.time} </time>}
                {item.title}
              </button>
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Popup />)
