import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { OrganizePanel } from './OrganizePanel'

vi.mock('../context/ToastContext.js', () => ({ useToast: () => ({ showToast: vi.fn(), toast: vi.fn() }) }))
vi.mock('../api/shows.js', () => ({
  fetchOrganizePreview: vi.fn(async () => ({
    renames: [],
    removals: [{ path: '/tv/Show/theme.mp3', reason: 'unrecognized file' }],
    unscanned: ['/tv/Show/Season 12/Chicago.Fire.S12E09.1080p.mkv'],
    showFolder: '/tv/Show',
  })),
  applyOrganize: vi.fn(),
}))

describe('OrganizePanel — unscanned videos (issue #144)', () => {
  it('lists unscanned videos as a rescan hint, not as files to remove', async () => {
    render(<OrganizePanel showId="s1" onDone={() => {}} />)
    fireEvent.click(screen.getAllByRole('button')[0]!)
    expect(await screen.findByText(/1 video file not in the library yet/)).toBeInTheDocument()
    expect(screen.getByText('Chicago.Fire.S12E09.1080p.mkv')).toBeInTheDocument()
    // Only the real removal gets a checkbox.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  })
})
