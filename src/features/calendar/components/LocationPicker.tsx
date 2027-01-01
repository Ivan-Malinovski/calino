import type { JSX, KeyboardEvent as ReactKeyboardEvent, FocusEvent as ReactFocusEvent } from 'react'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CalendarEvent } from '@/types'
import { getLocationSuggestions } from '../lib/locationSuggestions'
import styles from './EventModal.module.css'
import { useTranslation } from 'react-i18next'
import { useLocationSettingsStore } from '@/store/locationSettingsStore'
import { isAddressQuery, searchPlaces, type Place } from '../lib/onlineLocations'

interface LocationPickerProps {
  value: string
  events: CalendarEvent[]
  onChange: (value: string, place?: Place) => void
  placeholder?: string
  id?: string
  autoFocus?: boolean
  inputClassName?: string
  ariaLabel?: string
  onBlur?: () => void
  onEnter?: () => void
  preview?: boolean
  /** Selector for the editable combobox input. */
  'data-component'?: string
}

interface MenuPosition {
  left: number
  width: number
  top: number
  bottom: number
  maxHeight: number
  placement: 'above' | 'below'
}

// Match literal case-insensitive text, keeping original code point boundaries
// even when a case fold expands to more than one UTF-16 code unit.
function highlightedLabel(label: string, value: string): JSX.Element | string {
  const needle = Array.from(value.trim(), (char) => char.toLowerCase()).join('')
  if (!needle) return label
  let folded = ''
  let offset = 0
  const starts: number[] = []
  const ends: number[] = []
  for (const char of label) {
    const lower = char.toLowerCase()
    for (let i = 0; i < lower.length; i++) {
      starts.push(offset)
      ends.push(offset + char.length)
    }
    folded += lower
    offset += char.length
  }
  const spans: Array<{ start: number; end: number }> = []
  for (let from = 0; from < folded.length;) {
    const position = folded.indexOf(needle, from)
    if (position === -1) break
    const start = starts[position]
    const end = ends[position + needle.length - 1]
    const previous = spans.at(-1)
    if (previous && start <= previous.end) previous.end = Math.max(previous.end, end)
    else spans.push({ start, end })
    from = position + needle.length
  }
  if (!spans.length) return label
  let cursor = 0
  return (
    <>
      {spans.map(({ start, end }) => {
        const prefix = label.slice(cursor, start)
        cursor = end
        return (
          <span key={start}>
            {prefix}
            <strong data-component="location-query-match" className={styles.locationMatch}>
              {label.slice(start, end)}
            </strong>
          </span>
        )
      })}
      {label.slice(cursor)}
    </>
  )
}

export function LocationPicker({
  value,
  events,
  onChange,
  placeholder,
  id,
  autoFocus,
  inputClassName,
  ariaLabel,
  onBlur,
  onEnter,
  preview,
  'data-component': dataComponent = 'location-picker-input',
}: LocationPickerProps): JSX.Element {
  const { t } = useTranslation('calendar')
  const keyEncrypted = useLocationSettingsStore((s) => s.keyEncrypted)
  const [typed, setTyped] = useState(false)
  const [remote, setRemote] = useState<{
    query: string
    key: typeof keyEncrypted
    places: Place[]
    failed: boolean
  } | null>(null)
  const listboxId = useId()
  const generatedInputId = useId()
  const inputId = id ?? generatedInputId
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [open, setOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(-1)
  const [menuPosition, setMenuPosition] = useState<MenuPosition>({
    left: 0,
    width: 0,
    top: 0,
    bottom: 0,
    maxHeight: 200,
    placement: 'below',
  })
  const local = useMemo(() => getLocationSuggestions(events, value), [events, value])
  const active =
    open && typed && keyEncrypted && remote?.query === value && remote.key === keyEncrypted
      ? remote
      : null
  const suggestions = [
    ...local.map((label) => ({ label, place: undefined as Place | undefined, duplicate: false })),
    ...Array.from(new Map((active?.places ?? []).map((p) => [p.label, p])).values()).map(
      (place) => ({
        label: place.label,
        place,
        duplicate: local.includes(place.label),
      })
    ),
  ]
  useEffect(() => {
    if (!open || !typed || !keyEncrypted || !isAddressQuery(value)) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const key = await useLocationSettingsStore.getState().readKey()
        if (!key || controller.signal.aborted) return
        const places = await searchPlaces(value, key, controller.signal)
        if (!controller.signal.aborted)
          setRemote({ query: value, key: keyEncrypted, places, failed: false })
      } catch {
        if (!controller.signal.aborted)
          setRemote({ query: value, key: keyEncrypted, places: [], failed: true })
      }
    }, 450)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [value, open, typed, keyEncrypted])
  const listIsOpen = open && suggestions.length > 0

  const updateMenuPosition = useCallback((): void => {
    const input = inputRef.current
    if (!input) return
    const rect = input.getBoundingClientRect()
    const dialog = containerRef.current?.closest(
      '[role="dialog"], [data-component="event-preview"]'
    )
    const footer = dialog?.querySelector('[data-component="modal-footer"], [data-preview-footer]')
    const footerTop = footer?.getBoundingClientRect().top ?? window.innerHeight
    const gap = 4
    const spaceBelow = Math.max(0, Math.min(window.innerHeight, footerTop) - rect.bottom - gap)
    const spaceAbove = Math.max(0, rect.top - gap)
    const placement = spaceBelow < 110 && spaceAbove > spaceBelow ? 'above' : 'below'
    const availableSpace = placement === 'above' ? spaceAbove : spaceBelow

    setMenuPosition({
      left: rect.left,
      width: rect.width,
      top: rect.top,
      bottom: rect.bottom,
      maxHeight: Math.max(40, Math.min(200, availableSpace)),
      placement,
    })
  }, [])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (!containerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [open])

  useLayoutEffect(() => {
    if (!listIsOpen) return
    updateMenuPosition()
    window.addEventListener('resize', updateMenuPosition)
    document.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateMenuPosition)
      document.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [listIsOpen, updateMenuPosition])

  useEffect(() => {
    if (highlightedIndex < 0) return
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex])

  const selectSuggestion = (suggestion: (typeof suggestions)[number]): void => {
    const { label, place } = suggestion
    setTyped(false)
    setRemote(null)
    if (place) onChange(label, place)
    else onChange(label)
    setOpen(false)
    setHighlightedIndex(-1)
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    // The popup is portaled out of the editor's normal Tab order. Expose its
    // separate attribution disclosure as a keyboard stop without counting it
    // as a selectable address.
    if (event.key === 'Tab' && !event.shiftKey && listIsOpen && active?.places.length) {
      const summary = menuRef.current?.querySelector<HTMLElement>('summary')
      if (summary) {
        event.preventDefault()
        event.stopPropagation()
        summary.focus()
        return
      }
    }

    if (event.key === 'Escape') {
      if (!open || suggestions.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setHighlightedIndex(-1)
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      if (!open) setOpen(true)
      if (suggestions.length === 0) return
      setHighlightedIndex((current) => {
        if (event.key === 'ArrowDown') {
          return current < suggestions.length - 1 ? current + 1 : 0
        }
        return current > 0 ? current - 1 : suggestions.length - 1
      })
      return
    }

    if (event.key === 'Enter' && open && suggestions.length > 0) {
      event.preventDefault()
      event.stopPropagation()
      selectSuggestion(
        suggestions[
          highlightedIndex >= 0 && highlightedIndex < suggestions.length ? highlightedIndex : 0
        ]
      )
    } else if (event.key === 'Enter' && onEnter) {
      event.preventDefault()
      event.stopPropagation()
      onEnter()
    }
  }

  const closeOnBlur = (event: ReactFocusEvent): void => {
    const target = event.relatedTarget
    if (
      target instanceof Node &&
      (containerRef.current?.contains(target) || menuRef.current?.contains(target))
    )
      return
    setTyped(false)
    setRemote(null)
    setOpen(false)
    setHighlightedIndex(-1)
    onBlur?.()
  }

  return (
    <div ref={containerRef} className={styles.locationPicker} data-component="location-picker">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={listIsOpen}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={
          listIsOpen && highlightedIndex >= 0
            ? `${listboxId}-option-${highlightedIndex}`
            : undefined
        }
        id={inputId}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={value}
        onFocus={() => {
          setOpen(true)
          setHighlightedIndex(-1)
        }}
        onBlur={closeOnBlur}
        onChange={(event) => {
          setTyped(true)
          setRemote(null)
          onChange(event.target.value)
          setOpen(true)
          setHighlightedIndex(-1)
        }}
        onKeyDown={handleKeyDown}
        className={inputClassName ?? styles.modalInput}
        data-component={dataComponent}
      />
      {active?.failed && <small role="status">{t('modals.locationSearch.unavailable')}</small>}
      {listIsOpen &&
        createPortal(
          <div
            ref={menuRef}
            className={`${styles.locationSuggestions} ${preview ? styles.locationSuggestionsPreview : ''} ${active?.places.length ? styles.locationSuggestionsWithCredits : ''}`}
            data-component="location-picker-options"
            onBlur={closeOnBlur}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                inputRef.current?.focus()
                setOpen(false)
              } else if (e.key === 'Tab' && e.target instanceof Element) {
                const details = e.target.closest('details')
                if (!details) return
                const stops = Array.from(
                  details.querySelectorAll<HTMLElement>(details.open ? 'summary, a' : 'summary')
                )
                const atEdge = e.shiftKey ? e.target === stops[0] : e.target === stops.at(-1)
                if (atEdge) {
                  e.preventDefault()
                  e.stopPropagation()
                  inputRef.current?.focus()
                  setOpen(false)
                }
              }
            }}
            style={
              menuPosition.placement === 'above'
                ? {
                    left: menuPosition.left,
                    bottom: window.innerHeight - menuPosition.top + 4,
                    width: menuPosition.width,
                    maxHeight: menuPosition.maxHeight,
                  }
                : {
                    left: menuPosition.left,
                    top: menuPosition.bottom + 4,
                    width: menuPosition.width,
                    maxHeight: menuPosition.maxHeight,
                  }
            }
          >
            <ul id={listboxId} role="listbox" className={styles.locationSuggestionList}>
              {suggestions.map((suggestion, index) => (
                <li key={`${suggestion.label}-${index}`} role="presentation">
                  <button
                    ref={(element) => {
                      optionRefs.current[index] = element
                    }}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    id={`${listboxId}-option-${index}`}
                    aria-selected={index === highlightedIndex}
                    aria-label={
                      suggestion.duplicate
                        ? `${suggestion.label}, ${t('modals.locationSearch.onlineSource')}`
                        : suggestion.label
                    }
                    className={`${styles.locationSuggestion} ${
                      index === highlightedIndex ? styles.locationSuggestionActive : ''
                    }`}
                    data-component="location-picker-option"
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectSuggestion(suggestion)}
                  >
                    {highlightedLabel(suggestion.label, value)}
                    {suggestion.duplicate && (
                      <small className={styles.locationOnlineBadge}>
                        {t('modals.locationSearch.onlineSource')}
                      </small>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {!!active?.places.length && (
              <details
                className={styles.locationAttribution}
                data-component="location-picker-attribution"
              >
                <summary
                  aria-label={t('modals.locationSearch.searchCredits')}
                  title={t('modals.locationSearch.searchCredits')}
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <span aria-hidden="true">ⓘ</span>
                </summary>
                <small>
                  <a
                    href="https://www.geoapify.com/"
                    target="_blank"
                    rel="noreferrer"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    Geoapify
                  </a>{' '}
                  · ©{' '}
                  <a
                    href="https://www.openstreetmap.org/copyright"
                    onMouseDown={(e) => e.preventDefault()}
                    target="_blank"
                    rel="noreferrer"
                  >
                    OpenStreetMap
                  </a>
                </small>
              </details>
            )}
          </div>,
          document.body
        )}
    </div>
  )
}
