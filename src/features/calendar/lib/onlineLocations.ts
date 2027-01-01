export interface Place {
  label: string
  lat: number
  lon: number
}

export function validPoint(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  )
}

// Never send a URL, email/invite link, or control characters to the provider.
export function isAddressQuery(value: string): boolean {
  return (
    value.trim().length >= 3 &&
    value.length <= 250 &&
    !/(?:[:：@＠]|\/\/|\\|(?:\d{1,3}\.){3}\d{1,3}|[\p{L}\p{N}-]+[.．。｡]\p{L}{2,}(?=[^\p{L}]|$))/iu.test(
      value
    ) &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
}

export async function searchPlaces(
  query: string,
  key: string,
  signal: AbortSignal
): Promise<Place[]> {
  if (!isAddressQuery(query) || !key) return []
  const url = new URL('https://api.geoapify.com/v1/geocode/autocomplete')
  url.search = new URLSearchParams({
    text: query.trim(),
    apiKey: key,
    limit: '5',
    format: 'json',
  }).toString()
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new Error('Location lookup unavailable')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('results' in body) || !Array.isArray(body.results))
    return []
  return body.results.slice(0, 5).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return []
    const { formatted, lat, lon } = item as Record<string, unknown>
    if (
      typeof formatted !== 'string' ||
      formatted.length > 250 ||
      !isAddressQuery(formatted) ||
      !validPoint(lat, lon)
    )
      return []
    return [{ label: formatted, lat: lat as number, lon: lon as number }]
  })
}
