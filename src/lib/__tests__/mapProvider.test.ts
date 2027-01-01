import { describe, expect, it } from 'vitest'
import { buildMapUrl, locationWebUrl } from '../mapProvider'

describe('locationWebUrl', () => {
  it.each([
    ['https://example.com/meeting?room=1#join', 'https://example.com/meeting?room=1#join'],
    ['HTTP://example.com', 'HTTP://example.com'],
    ['  https://example.com/meeting%20room  ', 'https://example.com/meeting%20room'],
    ['http://localhost:3000/meeting', 'http://localhost:3000/meeting'],
    ['https://[::1]:8443/meeting', 'https://[::1]:8443/meeting'],
  ])('recognizes complete web URL %s', (input, output) => {
    expect(locationWebUrl(input)).toBe(output)
  })

  it.each([
    '',
    'Meeting room 5',
    'Room 5 https://example.com/meeting',
    'https://example.com/meeting room',
    'https://example.com/a\nb',
    'https://example.com/a\u0000b',
    'https:///example.com',
    'https://',
    'https://example.com:99999',
    'https://example.com/%zz',
    'https://example.com\\meeting',
    'https://user@example.com',
    '//example.com',
    'ftp://example.com',
    'mailto:example@example.com',
    'javascript:alert(1)',
    'data:text/html,test',
  ])('retains the map search for %s', (input) => {
    expect(locationWebUrl(input)).toBeUndefined()
  })
})

describe('buildMapUrl', () => {
  it.each([
    ['google', 'https://www.google.com/maps/search/?api=1&query='],
    ['apple', 'https://maps.apple.com/?q='],
    ['osm', 'https://www.openstreetmap.org/search?query='],
    ['mapy', 'https://mapy.com/en/zakladni?q='],
    ['geo', 'geo:0,0?q='],
  ] as const)('preserves %s provider search', (provider, prefix) => {
    expect(buildMapUrl(provider, 'Room 5 & 6')).toBe(prefix + 'Room%205%20%26%206')
  })
})
