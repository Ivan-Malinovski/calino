import { useRef, useId } from 'react'
export function TravelDurationSelect({
  options,
  value,
  change,
  label,
}: {
  options: { v: number | undefined; text: string }[]
  value: number | undefined
  change: (n: number | undefined) => void
  label: string
}) {
  const id = useId(),
    panel = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null)
  function close() {
    panel.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }
  function open() {
    const p = panel.current,
      b = trigger.current
    if (!p || !b) return
    if (p.matches(':popover-open')) return close()
    const r = b.getBoundingClientRect()
    p.style.left = Math.max(5, Math.min(r.left, innerWidth - 165)) + 'px'
    const below = innerHeight - r.bottom - 8,
      above = r.top - 8,
      up = below < 205 && above > below
    p.style.maxHeight = Math.min(250, up ? above : below) + 'px'
    p.style.top = up ? 'auto' : `${r.bottom + 4}px`
    p.style.bottom = up ? `${innerHeight - r.top + 4}px` : 'auto'
    p.showPopover()
    p.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        type="button"
        className="event-detail-travel-trigger"
        id="travel-duration-select"
        aria-label={label + ': ' + (options.find((o) => o.v === value)?.text ?? options[0].text)}
        ref={trigger}
        aria-haspopup="listbox"
        aria-expanded="false"
        aria-controls={id}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            open()
          }
        }}
      >
        {options.find((o) => o.v === value)?.text ?? options[0].text}{' '}
        <span aria-hidden="true">⌄</span>
      </button>
      <div
        popover="auto"
        ref={panel}
        id={id}
        role="listbox"
        aria-label={label}
        className="event-detail-travel-menu"
        onToggle={(e) =>
          trigger.current?.setAttribute(
            'aria-expanded',
            String(e.currentTarget.matches(':popover-open'))
          )
        }
        onKeyDown={(e) => {
          const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
          const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.preventDefault()
            close()
          } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            e.preventDefault()
            buttons[
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? buttons.length - 1
                  : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
            ].focus({ preventScroll: true })
            document.activeElement?.scrollIntoView({ block: 'nearest' })
          }
        }}
      >
        {options.map((o) => (
          <button
            type="button"
            role="option"
            key={o.v ?? 'none'}
            aria-selected={(o.v ?? 0) === (value ?? 0)}
            onClick={() => {
              change(o.v)
              close()
            }}
          >
            {o.text}
          </button>
        ))}
      </div>
    </>
  )
}
