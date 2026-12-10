import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getAlias = vi.fn()
const choose = vi.fn()
const clear = vi.fn()

vi.mock('@/lib/clientCertificate', () => ({
  getClientCertificateAlias: () => getAlias(),
  chooseClientCertificate: () => choose(),
  clearClientCertificate: () => clear(),
}))

const { ClientCertificateSettings } = await import('../ClientCertificateSettings')

describe('ClientCertificateSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clear.mockResolvedValue(undefined)
  })

  it('offers to choose a certificate when none is set', async () => {
    getAlias.mockResolvedValue(null)
    choose.mockResolvedValue('caldav-client')
    render(<ClientCertificateSettings />)

    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }))

    expect(await screen.findByText('Sent to servers that ask for one: caldav-client')).toBeTruthy()
    expect(choose).toHaveBeenCalledOnce()
  })

  it('shows the chosen alias and clears it', async () => {
    getAlias.mockResolvedValue('caldav-client')
    render(<ClientCertificateSettings />)

    expect(await screen.findByText('Sent to servers that ask for one: caldav-client')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(clear).toHaveBeenCalledOnce())
    expect(await screen.findByRole('button', { name: 'Choose' })).toBeTruthy()
    expect(screen.queryByText(/caldav-client/)).toBeNull()
  })

  it('keeps the current choice when the picker is dismissed', async () => {
    getAlias.mockResolvedValue('caldav-client')
    // The native side resolves with the existing alias on cancel.
    choose.mockResolvedValue('caldav-client')
    render(<ClientCertificateSettings />)

    fireEvent.click(await screen.findByRole('button', { name: 'Change' }))

    await waitFor(() => expect(choose).toHaveBeenCalledOnce())
    expect(screen.getByText('Sent to servers that ask for one: caldav-client')).toBeTruthy()
  })
})
