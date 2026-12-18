import { useTranslation } from 'react-i18next'
import './eventDetails.css'
import styles from './EventModal.module.css'
import { useId, useState, useRef } from 'react'
import type { CalendarEvent } from '@/types'
import { useCalendarStore } from '@/store/calendarStore'
export function RelatedItemsPicker({
  candidates,
  ids,
  change,
}: {
  candidates: CalendarEvent[]
  ids: string[]
  change: (ids: string[]) => void
}) {
  const { t } = useTranslation('calendar')
  const events = useCalendarStore((s) => s.events),
    [editing, setEditing] = useState(false),
    [q, setQ] = useState(''),
    [expanded, setExpanded] = useState(false),
    [limit, setLimit] = useState(12)
  const input = useRef<HTMLInputElement>(null),
    id = useId()
  const norm = (s: string) => s.trim().toLocaleLowerCase().replaceAll('ё', 'е')
  const matches = norm(q)
    ? candidates.filter((e) => !ids.includes(e.id) && norm(e.title).includes(norm(q)))
    : []
  return (
    <section className="event-detail-links">
      <div className="event-detail-linkbar">
        {editing ? (
          <>
            <label className={styles.label} htmlFor={id}>
              {t('modals.eventForm.relatedTo')}
            </label>
            <input
              autoFocus
              id={id}
              ref={input}
              type="search"
              value={q}
              placeholder={t('ui.relatedItems.search')}
              onChange={(e) => {
                setQ(e.target.value)
                setLimit(12)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setQ('')
                  setEditing(false)
                }
              }}
            />
            <button
              type="button"
              aria-label={t('ui.relatedItems.close')}
              onClick={() => {
                setQ('')
                setEditing(false)
              }}
            >
              ×
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setEditing(true)}>
            {t(ids.length ? 'ui.relatedItems.add' : 'ui.relatedItems.start')}
          </button>
        )}
      </div>
      <div className="event-detail-chips">
        {ids.slice(0, expanded ? Infinity : 3).map((key) => {
          const name = events.find((e) => e.id === key)?.title || key
          return (
            <button
              type="button"
              className="linked"
              key={key}
              title={name}
              aria-label={t('ui.relatedItems.unlink', { name })}
              onClick={() => change(ids.filter((i) => i !== key))}
            >
              <span>{name}</span> ×
            </button>
          )
        })}
        {ids.length > 3 && (
          <button type="button" onClick={() => setExpanded(!expanded)}>
            {expanded
              ? t('ui.relatedItems.less')
              : t('ui.relatedItems.moreCount', { count: ids.length - 3 })}
          </button>
        )}
      </div>
      {norm(q) && (
        <div className="event-detail-matches" aria-label={t('ui.relatedItems.results')}>
          {matches.slice(0, limit).map((ev) => (
            <button
              type="button"
              key={ev.id}
              aria-label={t('ui.relatedItems.link', { name: ev.title })}
              onClick={() => {
                change([...ids, ev.id])
                setQ('')
                setEditing(false)
              }}
            >
              {ev.title}
            </button>
          ))}
          {matches.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 12)}>
              {t('ui.relatedItems.more')}
            </button>
          )}
          {!matches.length && <small>{t('ui.relatedItems.empty')}</small>}
        </div>
      )}
    </section>
  )
}
