import { useMemo, useState, type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { homeMidnight, formatHomeClock, useHomeTimezone } from '@/lib/homeTimezone'
import { addDays } from '@/lib/datetime'
import { useSettingsStore } from '@/store/settingsStore'
import { daylight, validLocation } from '../lib/todaySky'
import styles from './TodayView.module.css'

const cities: Record<string, [number, number]> = {
  Copenhagen: [55.68, 12.57],
  Oslo: [59.91, 10.75],
  Tromsø: [69.65, 18.96],
  Stockholm: [59.33, 18.07],
  Helsinki: [60.17, 24.94],
  Reykjavík: [64.15, -21.94],
  London: [51.51, -0.13],
  Paris: [48.86, 2.35],
  Berlin: [52.52, 13.4],
  Amsterdam: [52.37, 4.9],
  Madrid: [40.42, -3.7],
  Rome: [41.9, 12.5],
  Tokyo: [35.68, 139.69],
  Bangkok: [13.76, 100.5],
  Beijing: [39.9, 116.41],
  Singapore: [1.29, 103.85],
  Delhi: [28.61, 77.21],
  Sydney: [-33.87, 151.21],
  Auckland: [-36.85, 174.76],
  'Cape Town': [-33.92, 18.42],
  Nairobi: [-1.29, 36.82],
  'New York': [40.71, -74.01],
  Toronto: [43.65, -79.38],
  Chicago: [41.88, -87.63],
  'San Francisco': [37.77, -122.42],
  'Los Angeles': [34.05, -118.24],
  'Mexico City': [19.43, -99.13],
  'São Paulo': [-23.55, -46.63],
}
export function TodaySkySettings({ day }: { day: string }): JSX.Element {
  const { t } = useTranslation('calendar')
  const location = useSettingsStore((s) => s.todayLocation)
  const animate = useSettingsStore((s) => s.todayMotion)
  const update = useSettingsStore((s) => s.updateSettings)
  const format = useSettingsStore((s) => s.timeFormat)
  const zone = useHomeTimezone()
  const [lat, setLat] = useState(String(location?.latitude ?? ''))
  const [lon, setLon] = useState(String(location?.longitude ?? ''))
  const [enabled, setEnabled] = useState(!!location)
  const [city, setCity] = useState(
    () =>
      Object.keys(cities).find(
        (k) => cities[k][0] === location?.latitude && cities[k][1] === location?.longitude
      ) ?? ''
  )
  const start = +homeMidnight(day),
    end = +homeMidnight(addDays(day, 1))
  const times = useMemo(
    () => (location ? daylight(start, end, location) : null),
    [location, start, end]
  )
  function change(a: string, b: string) {
    setLat(a)
    setLon(b)
    const coords = { latitude: Number(a), longitude: Number(b) }
    update({ todayLocation: a && b && validLocation(coords) ? coords : null })
  }
  const clock = (ms: number) => formatHomeClock(new Date(ms), format)
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={animate}
          onChange={() => update({ todayMotion: !animate })}
        />
        {t('today.motion')}
      </label>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={() => {
            if (enabled) update({ todayLocation: null })
            else change(lat, lon)
            setEnabled(!enabled)
          }}
        />
        {t('today.daylight')}
      </label>
      {enabled && (
        <div className={styles.coordinates}>
          <p>{t('today.localSky')}</p>
          <select
            aria-label={t('today.daylight')}
            value={city}
            onChange={(e) => {
              const key = e.target.value
              setCity(key)
              if (key) change(String(cities[key][0]), String(cities[key][1]))
            }}
          >
            <option value="">{t('today.custom')}</option>
            {Object.keys(cities)
              .sort()
              .map((key) => (
                <option key={key}>{key}</option>
              ))}
          </select>
          <label>
            {t('today.lat')}
            <input
              type="number"
              min="-90"
              max="90"
              step="any"
              value={lat}
              onChange={(e) => {
                setCity('')
                change(e.target.value, lon)
              }}
            />
          </label>
          <label>
            {t('today.lon')}
            <input
              type="number"
              min="-180"
              max="180"
              step="any"
              value={lon}
              onChange={(e) => {
                setCity('')
                change(lat, e.target.value)
              }}
            />
          </label>
          <p role="status">
            {times?.continuous
              ? t(`today.${times.continuous}`)
              : times
                ? `${t('today.sunrise')} ${times.rise ? clock(times.rise) : '—'} · ${t('today.sunset')} ${times.set ? clock(times.set) : '—'} · ${zone}`
                : t('today.invalid')}
          </p>
        </div>
      )}
    </>
  )
}
