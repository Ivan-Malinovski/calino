import type { Phase } from './todayComposition'

export type Coordinates = { latitude: number; longitude: number }
export function validLocation(value: Coordinates | null | undefined): value is Coordinates {
  return (
    !!value &&
    Number.isFinite(value.latitude) &&
    Math.abs(value.latitude) <= 90 &&
    Number.isFinite(value.longitude) &&
    Math.abs(value.longitude) <= 180
  )
}
const rad = Math.PI / 180
const sin = (d: number) => Math.sin(d * rad)
const cos = (d: number) => Math.cos(d * rad)
const mod = (degrees: number) => ((degrees % 360) + 360) % 360
const days = (ms: number) => ms / 86400000 - 10957.5 // J2000 noon UTC
function solarLongitude(d: number) {
  const anomaly = 357.529 + 0.98560028 * d
  return 280.459 + 0.98564736 * d + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly)
}
// Apparent solar centre, from mean sidereal time and ecliptic longitude.
// Work in UTC instants: no time-zone offset assumptions, even across DST.
export function sunPosition(ms: number, { latitude, longitude }: Coordinates) {
  const d = days(ms),
    lambda = solarLongitude(d),
    tilt = 23.439 - 0.00000036 * d
  const ra = Math.atan2(cos(tilt) * sin(lambda), cos(lambda)) / rad
  const dec = Math.asin(sin(tilt) * sin(lambda)) / rad
  const angle = mod(280.46061837 + 360.98564736629 * d + longitude - ra)
  const altitude =
    Math.asin(
      Math.max(-1, Math.min(1, sin(latitude) * sin(dec) + cos(latitude) * cos(dec) * cos(angle)))
    ) / rad
  return { altitude, rising: angle >= 180, minimum: Math.abs(latitude + dec) - 90 }
}
export function skyPhase(now: Date, hour: number, location?: Coordinates | null): Phase {
  if (!validLocation(location))
    return hour < 5 || hour >= 21 ? 'night' : hour < 9 ? 'dawn' : hour < 17 ? 'day' : 'dusk'
  const { altitude, rising, minimum } = sunPosition(+now, location)
  if (altitude < -6) return 'night' // end of civil twilight
  if (altitude >= 6) return 'day'
  // Keep the low winter sun warm without flipping dawn/dusk at a polar midnight.
  if (minimum >= -0.833) return 'day'
  return rising ? 'dawn' : 'dusk'
}
// Horizon crossings in the selected calendar day. A polar day or night may
// have neither. Include refraction and the apparent radius of the sun.
export function daylight(start: number, end: number, location: Coordinates) {
  const altitude = (at: number) => sunPosition(at, location).altitude
  const above = (at: number) => altitude(at) >= -0.833
  const result: { rise?: number; set?: number; continuous?: 'polarDay' | 'polarNight' } = {}
  // Bracket local extrema, including near midnight. Short polar sunsets
  // can fall entirely between even closely spaced samples.
  const step = 3600000,
    points = [start, end - 1]
  for (let t = start; t < end + step; t += step) {
    const left = altitude(t - step),
      centre = altitude(t),
      right = altitude(t + step)
    if ((centre - left) * (right - centre) > 0) continue
    const direction = centre >= left ? 1 : -1
    let lo = t - step,
      hi = t + step
    while (hi - lo > 1000) {
      const a = lo + (hi - lo) / 3,
        b = hi - (hi - lo) / 3
      if (direction * altitude(a) < direction * altitude(b)) lo = a
      else hi = b
    }
    const peak = (lo + hi) / 2
    if (peak > start && peak < end) points.push(peak)
  }
  points.sort((a, b) => a - b)
  for (let i = 1; i < points.length; i++) {
    let lo = points[i - 1],
      hi = points[i]
    const up = above(lo)
    if (above(hi) === up) continue
    while (hi - lo > 1000) {
      const mid = (lo + hi) / 2
      if (above(mid) === up) lo = mid
      else hi = mid
    }
    result[up ? 'set' : 'rise'] ??= Math.floor(hi)
  }
  if (result.rise === undefined && result.set === undefined)
    result.continuous = above(start) ? 'polarDay' : 'polarNight'
  return result
}
// Principal lunar longitude terms. 0 = new, 0.25 = first quarter, 0.5 = full.
export function lunarPhase(ms: number) {
  const d = days(ms),
    m = 134.963 + 13.064993 * d,
    elong = 297.85 + 12.190749 * d
  const moon =
    218.316 +
    13.176396 * d +
    6.289 * sin(m) +
    1.274 * sin(2 * elong - m) +
    0.658 * sin(2 * elong) +
    0.214 * sin(2 * m) -
    0.186 * sin(357.529 + 0.98560028 * d)
  return mod(moon - solarLongitude(d)) / 360
}
