/**
 * Perso : sélecteur de date et liste de calendriers aux couleurs du thème.
 *
 * Les deux remplacent un contrôle natif du navigateur (calendrier <input type="date">
 * et <select>), qui ne se thématisent pas. Ils s'ouvrent dans un portail pour ne pas
 * être coupés par la fenêtre d'édition.
 */
import {
  type CSSProperties,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

// ─── Position sous un élément, dans un portail ──────────────────────────────

function usePopoverPosition(
  anchor: RefObject<HTMLElement | null>,
  open: boolean,
  width: number
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ display: 'none' })
  useLayoutEffect(() => {
    if (!open) return
    const place = (): void => {
      const el = anchor.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const w = Math.max(width, r.width)
      const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8)
      const below = window.innerHeight - r.bottom
      const top = below < 330 && r.top > below ? undefined : r.bottom + 6
      const bottom = top === undefined ? window.innerHeight - r.top + 6 : undefined
      setStyle({ position: 'fixed', left, top, bottom, width: w, zIndex: 10000 })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, open, width])
  return style
}

function useDismiss(
  open: boolean,
  refs: RefObject<HTMLElement | null>[],
  onClose: () => void
): void {
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent): void => {
      if (refs.some((r) => r.current?.contains(e.target as Node))) return
      onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [open, refs, onClose])
}

const panelStyle: CSSProperties = {
  background: 'var(--panel, #28292b)',
  color: 'var(--ink, #dddddd)',
  border: '1px solid rgba(255, 255, 255, 0.08)',
  borderRadius: 10,
  boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
  padding: 10,
  fontFamily: 'var(--font-sans, inherit)',
  boxSizing: 'border-box',
}

// ─── Calendrier ─────────────────────────────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, '0')
const toKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const fromKey = (key: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

interface DatePopoverProps {
  anchor: RefObject<HTMLElement | null>
  open: boolean
  value: string
  min?: string
  max?: string
  firstDayOfWeek: number
  locale?: string
  onPick: (value: string) => void
  onClose: () => void
}

export function PersoDatePopover({
  anchor,
  open,
  value,
  min,
  max,
  firstDayOfWeek,
  locale,
  onPick,
  onClose,
}: DatePopoverProps): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement>(null)
  const selected = fromKey(value)
  const [month, setMonth] = useState(() => {
    const base = selected ?? new Date()
    return new Date(base.getFullYear(), base.getMonth(), 1)
  })
  useEffect(() => {
    if (!open) return
    const base = fromKey(value) ?? new Date()
    setMonth(new Date(base.getFullYear(), base.getMonth(), 1))
  }, [open, value])

  const style = usePopoverPosition(anchor, open, 268)
  useDismiss(open, [panelRef, anchor], onClose)
  if (!open) return null

  const todayKey = toKey(new Date())
  const offset = (month.getDay() - firstDayOfWeek + 7) % 7
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset)
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
  )
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 7 + ((firstDayOfWeek + i) % 7))
      .toLocaleDateString(locale, { weekday: 'short' })
      .slice(0, 2)
  )
  const title = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
  const shift = (n: number): void => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))

  const navBtn: CSSProperties = {
    background: 'none',
    border: 'none',
    color: 'var(--ink-2, #aaaaaa)',
    cursor: 'pointer',
    fontSize: 18,
    width: 32,
    height: 32,
    borderRadius: 8,
  }

  return createPortal(
    <div ref={panelRef} style={{ ...style, ...panelStyle }} data-component="perso-date-popover">
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
        <button type="button" style={navBtn} onClick={() => shift(-1)} aria-label="Previous month">
          ‹
        </button>
        <div style={{ flex: 1, textAlign: 'center', fontWeight: 600, fontSize: 14 }}>
          {title.charAt(0).toUpperCase() + title.slice(1)}
        </div>
        <button type="button" style={navBtn} onClick={() => shift(1)} aria-label="Next month">
          ›
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {weekdays.map((w) => (
          <div
            key={w}
            style={{
              textAlign: 'center',
              fontSize: 11,
              color: 'var(--ink-3, #8c8c8c)',
              padding: '4px 0',
              textTransform: 'uppercase',
            }}
          >
            {w}
          </div>
        ))}
        {days.map((d) => {
          const key = toKey(d)
          const inMonth = d.getMonth() === month.getMonth()
          const isSelected = key === value
          const isToday = key === todayKey
          const disabled = (min !== undefined && key < min) || (max !== undefined && key > max)
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => {
                onPick(key)
                onClose()
              }}
              style={{
                height: 32,
                border: 'none',
                borderRadius: 8,
                cursor: disabled ? 'default' : 'pointer',
                fontSize: 13,
                fontFamily: 'inherit',
                background: isSelected ? 'var(--accent, #7dbc25)' : 'transparent',
                color: isSelected
                  ? '#ffffff'
                  : isToday
                    ? 'var(--accent, #7dbc25)'
                    : inMonth
                      ? 'var(--ink, #dddddd)'
                      : 'var(--ink-3, #8c8c8c)',
                fontWeight: isSelected || isToday ? 600 : 400,
                opacity: disabled ? 0.35 : inMonth ? 1 : 0.6,
              }}
              onMouseEnter={(e) => {
                if (!isSelected && !disabled) e.currentTarget.style.background = 'rgba(255,255,255,0.07)'
              }}
              onMouseLeave={(e) => {
                if (!isSelected) e.currentTarget.style.background = 'transparent'
              }}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>
    </div>,
    document.body
  )
}

// ─── Liste des calendriers avec pastilles ───────────────────────────────────

export interface PersoSelectOption {
  value: string
  label: string
  color?: string
}

interface CalendarSelectProps {
  id?: string
  value: string
  options: PersoSelectOption[]
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
  dataComponent?: string
}

const dot = (color?: string): JSX.Element => (
  <span
    aria-hidden="true"
    style={{
      width: 10,
      height: 10,
      borderRadius: '50%',
      flexShrink: 0,
      background: color ?? 'transparent',
      boxShadow: '0 0 0 1px rgba(255,255,255,0.12)',
    }}
  />
)

export function PersoCalendarSelect({
  id,
  value,
  options,
  onChange,
  disabled,
  className,
  dataComponent,
}: CalendarSelectProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)
  const style = usePopoverPosition(buttonRef, open, 180)
  useDismiss(open, [listRef, buttonRef], () => setOpen(false))

  useEffect(() => {
    if (open) setActive(Math.max(0, options.findIndex((o) => o.value === value)))
  }, [open, options, value])

  const choose = (v: string): void => {
    if (v !== value) onChange(v)
    setOpen(false)
    buttonRef.current?.focus()
  }

  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      setOpen(true)
      return
    }
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(options.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const o = options[active]
      if (o) choose(o.value)
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className={className}
        data-component={dataComponent}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
        style={{ display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left', cursor: disabled ? 'default' : 'pointer' }}
      >
        {dot(current?.color)}
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current?.label ?? ''}
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            style={{ ...style, ...panelStyle, padding: 5 }}
            data-component="perso-calendar-list"
          >
            {options.map((o, i) => (
              <div
                key={o.value}
                role="option"
                aria-selected={o.value === value}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(o.value)}
                onMouseEnter={() => setActive(i)}
                data-active={i === active ? 'true' : undefined}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '7px 10px',
                  borderRadius: 7,
                  fontSize: 13,
                  cursor: 'pointer',
                  background: i === active ? 'rgba(255,255,255,0.08)' : 'transparent',
                  fontWeight: o.value === value ? 600 : 400,
                }}
              >
                {dot(o.color)}
                {o.label}
              </div>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}

// ─── Date modifiable en place (aperçu d'un événement) ───────────────────────

interface InlineDateProps {
  value: string
  label: string
  firstDayOfWeek: number
  locale?: string
  className?: string
  onChange: (value: string) => void
  onDone: () => void
}

/** Affiche la date et ouvre tout de suite le calendrier du thème. */
export function PersoInlineDate({
  value,
  label,
  firstDayOfWeek,
  locale,
  className,
  onChange,
  onDone,
}: InlineDateProps): JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(true)
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={className}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((o) => !o)
        }}
        style={{ cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
      >
        {label}
      </button>
      <PersoDatePopover
        anchor={ref}
        open={open}
        value={value}
        firstDayOfWeek={firstDayOfWeek}
        locale={locale}
        onPick={onChange}
        onClose={() => {
          setOpen(false)
          onDone()
        }}
      />
    </>
  )
}
