import type { MapProvider } from '@/types'

/** Builds a maps URL for the given provider from a raw location string. */
export function buildMapUrl(provider: MapProvider, location: string): string {
  const query = encodeURIComponent(location)
  switch (provider) {
    case 'apple':
      return `https://maps.apple.com/?q=${query}`
    case 'osm':
      return `https://www.openstreetmap.org/search?query=${query}`
    case 'mapy':
      return `https://mapy.com/en/zakladni?q=${query}`
    case 'geo':
      return `geo:0,0?q=${query}`
    case 'google':
    default:
      return `https://www.google.com/maps/search/?api=1&query=${query}`
  }
}

/** A standalone web URL is a destination, not a geographical search term. */
export function locationWebUrl(location: string): string | undefined {
  const value = location.trim()
  // URL() repairs missing slashes, backslashes, and whitespace; require a
  // complete, explicit http(s) URL rather than interpreting malformed text.
  if (
    !/^https?:\/\/[^/?#]/i.test(value) ||
    /[\s\\]/.test(value) ||
    Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    /%(?![\da-f]{2})/i.test(value)
  ) {
    return undefined
  }
  try {
    const url = new URL(value)
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname &&
      !url.username &&
      !url.password
    ) {
      return value
    }
  } catch {
    // Invalid URL: retain the ordinary map-search behavior.
  }
  return undefined
}
