import { describe, it, expect, vi } from 'vitest'
import { isAddressQuery, searchPlaces, validPoint } from '../onlineLocations'

describe('optional address searching', () => {
  it.each([
    'https://zoom.us/join',
    '//192.0.2.1/meeting-secret',
    'meet.example.test)',
    'Room 192.0.2.1',
    'meet.example.test,',
    '会议.中国/join',
    '会议。中国）',
    'մուտք.հայ/meeting',
    'Room https://example.com/join',
    'meet.google.com',
    'someone@example.org',
    'javascript:alert(1)',
    'ABC\nDEF',
    'ab',
  ])('excludes %s', (value) => {
    expect(isAddressQuery(value)).toBe(false)
  })
  it.each(['Herlev Station', '123 Main St', 'Nørrebrogade 15, 2. sal', '北京 中国'])(
    'allows %s',
    (value) => {
      expect(isAddressQuery(value)).toBe(true)
    }
  )
  it('only sends address text, omits credentials, validates points', async () => {
    const mock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { formatted: 'Test Street, Copenhagen', lat: 55, lon: 12 },
            { formatted: 'Invalid', lat: 500, lon: 12 },
            { formatted: 'URL https://example.com', lat: 55, lon: 12 },
          ],
        })
      )
    )
    try {
      expect(await searchPlaces('Test Street', 'test-key', new AbortController().signal)).toEqual([
        { label: 'Test Street, Copenhagen', lat: 55, lon: 12 },
      ])
      const [url, opts] = mock.mock.calls[0]
      expect(new URL(String(url)).searchParams.get('text')).toBe('Test Street')
      expect(opts).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' })
      await searchPlaces('https://example.com', 'test-key', new AbortController().signal)
      expect(mock).toHaveBeenCalledTimes(1)
    } finally {
      mock.mockRestore()
    }
  })
  it('rejects invalid coordinates', () => {
    expect(validPoint('55', 12)).toBe(false)
    expect(validPoint(55, Infinity)).toBe(false)
    expect(validPoint(0, 0)).toBe(true)
  })
})
