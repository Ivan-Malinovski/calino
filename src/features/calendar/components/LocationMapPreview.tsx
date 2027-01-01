import { useContext, useEffect, useRef, useState } from 'react'
import { ThemeContext } from '@/components/ThemeContext'
import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '@/types'
import { canReadImportedPoint, readImportedPoint } from '../lib/importedEventPoint'
import { validPoint, type Place } from '../lib/onlineLocations'
import { matchingEventPlace, useLocationSettingsStore } from '@/store/locationSettingsStore'
import styles from './LocationMapPreview.module.css'

export function LocationMapPreview({ event }: { event: CalendarEvent }) {
  // Remount for every exact identity/revision/location; an older asynchronous
  // raw-resource result must never be shown after another event is selected.
  return (
    <EventPoint
      key={JSON.stringify([
        event.id,
        event.calendarId,
        event.uid,
        event.resourceHref,
        event.etag,
        event.location,
        event.recurrenceId,
        event.syncStatus,
        canReadImportedPoint(event),
      ])}
      event={event}
    />
  )
}

function EventPoint({ event }: { event: CalendarEvent }) {
  const local = useLocationSettingsStore((s) => matchingEventPlace(s.places, event))
  const [snapshot] = useState(event)
  const eligible = canReadImportedPoint(snapshot)
  const [imported, setImported] = useState<{ point?: Place } | null>(null)
  useEffect(() => {
    if (!eligible) return
    let disposed = false
    void readImportedPoint(snapshot).then((point) => {
      if (!disposed) setImported({ point })
    })
    return () => {
      disposed = true
    }
  }, [snapshot, eligible])
  if (eligible && !imported) return null
  const place = imported?.point ?? local
  return place && validPoint(place.lat, place.lon) ? (
    <Preview key={JSON.stringify(place)} place={place} />
  ) : null
}

function Preview({ place }: { place: Place }) {
  const { t } = useTranslation('calendar')
  const dark = useContext(ThemeContext)?.effectiveMode === 'dark'
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!open) return
    let disposed = false
    let cleanup = () => {}
    void Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl.css'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'),
    ])
      .then(([lib, , worker]) => {
        if (disposed || !ref.current) return
        lib.setWorkerUrl(worker.default)
        const map = new lib.Map({
          container: ref.current,
          style: dark
            ? 'https://tiles.openfreemap.org/styles/dark'
            : 'https://tiles.openfreemap.org/styles/positron',
          center: [place.lon, Math.max(-85, Math.min(85, place.lat))],
          zoom: 15,
          interactive: false,
          attributionControl: false,
        })
        cleanup = () => map.remove()
        new lib.Marker().setLngLat([place.lon, place.lat]).addTo(map)
        map.on('error', () => {
          if (!disposed) setFailed(true)
        })
      })
      .catch(() => {
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      cleanup()
    }
  }, [open, place, dark])
  return (
    <div className={styles.container}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          setFailed(false)
        }}
      >
        {t(open ? 'modals.locationSearch.hideMap' : 'modals.locationSearch.showMap')}
      </button>
      {open && (
        <div className={styles.frame} data-component="location-map-frame">
          <div ref={ref} className={styles.map} data-component="location-map-preview" />
          <details className={styles.attribution} data-component="location-map-attribution">
            <summary
              aria-label={t('modals.locationSearch.mapCredits')}
              title={t('modals.locationSearch.mapCredits')}
            >
              <span aria-hidden="true">ⓘ</span>
            </summary>
            <small>
              <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
                OpenFreeMap
              </a>{' '}
              · ©{' '}
              <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
                OpenMapTiles
              </a>{' '}
              ·{' '}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                OpenStreetMap
              </a>
            </small>
          </details>
        </div>
      )}
      {failed && <small role="status">{t('modals.locationSearch.unavailable')}</small>}
    </div>
  )
}
