import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '@/types'
import type { Place } from '../../lib/onlineLocations'
import { LocationMapPreview } from '../LocationMapPreview'
import { readImportedPoint } from '../../lib/importedEventPoint'

vi.mock('../../lib/importedEventPoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/importedEventPoint')>()),
  readImportedPoint: vi.fn(),
}))

const event: CalendarEvent = {
  id: 'same-id',
  calendarId: 'original',
  uid: 'shared',
  title: 'Meeting',
  location: 'Office',
  resourceHref: 'https://dav.example.test/cal/current/event.ics',
  etag: '"v1"',
  start: '2027-01-01T10:00:00Z',
  end: '2027-01-01T11:00:00Z',
  isAllDay: false,
}

function deferred() {
  let resolve!: (point: Place | undefined) => void
  const promise = new Promise<Place | undefined>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('LocationMapPreview account identity', () => {
  it('discards the prior calendar lookup even when every other event field is unchanged', async () => {
    const old = deferred()
    const current = deferred()
    vi.mocked(readImportedPoint).mockImplementation((item) =>
      item.calendarId === 'original' ? old.promise : current.promise
    )

    const view = render(<LocationMapPreview event={event} />)
    view.rerender(<LocationMapPreview event={{ ...event, calendarId: 'destination' }} />)
    expect(vi.mocked(readImportedPoint).mock.calls.map(([item]) => item.calendarId)).toEqual([
      'original',
      'destination',
    ])

    await act(async () => {
      old.resolve({ label: 'Office', lat: 52, lon: 13 })
    })
    expect(screen.queryByRole('button', { name: /Show map/ })).not.toBeInTheDocument()
    await act(async () => {
      current.resolve(undefined)
    })
    expect(screen.queryByRole('button', { name: /Show map/ })).not.toBeInTheDocument()
  })
})
