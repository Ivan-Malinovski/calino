// Intentionally no app bootstrap or store imports: the main webview owns sync.
import { ChevronLeft, ChevronRight, Expand, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { native, send, type Model } from './miniBridge'
import styles from './MiniCalendar.module.css'
const exit = (hide: boolean): void => {
  void native('exit_mini', { hide })
}
export function Popup(): JSX.Element | null {
  const [model, update] = useState<Model>()
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const receive = (e: Event) => {
      const data = (e as CustomEvent<Model | { saved: string }>).detail
      if ('saved' in data) setDraft((old) => (old === data.saved ? '' : old))
      else update(data)
    }
    const visible = (e: Event) => {
      if ((e as CustomEvent<boolean>).detail) {
        send({ type: 'ready' })
        input.current?.focus()
      } else update(undefined)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exit(true)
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
  const { labels: l } = model
  return (
    <div
      role="dialog"
      style={model.theme as CSSProperties}
      aria-label={l.mini}
      className={styles.mini}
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
      <div role="status">{model.message}</div>
      <div className={styles.month}>
        {model.weekdays.map((day, i) => (
          <small key={i}>{day}</small>
        ))}
        {model.days.map((d) => (
          <button
            key={d.id}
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
        ))}
      </div>
      <h3>{model.heading}</h3>
      <div className={styles.agenda} data-component="mini-agenda">
        {model.agenda.map((item, i) => (
          <div key={i}>
            {item.heading && <h3>{item.heading}</h3>}
            <p style={{ borderInlineStart: `3px solid ${item.color ?? 'var(--accent)'}` }}>
              {item.time && <time>{item.time} </time>}
              {item.title}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<Popup />)
