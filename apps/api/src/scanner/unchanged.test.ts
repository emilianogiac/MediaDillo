import { describe, it, expect, vi } from 'vitest'

vi.mock('@mediadillo/db', () => ({ prisma: {} }))

import { isFileUnchanged, isMovieFolderUnchanged } from './unchanged.js'
import type { StoredFileStamp } from './unchanged.js'

const SCANNED_AT = new Date('2026-12-01T00:00:00Z')
const SIZE = BigInt(1_500_000_000)

function stored(overrides: Partial<StoredFileStamp> = {}): StoredFileStamp {
  return { sizeBytes: SIZE, scannedAt: SCANNED_AT, durationS: 2700, ...overrides }
}

const observed = { sizeBytes: SIZE, mtimeMs: SCANNED_AT.getTime() - 86_400_000 }

describe('isFileUnchanged', () => {
  it('is unchanged when size matches, mtime predates the last probe, and duration is stored', () => {
    expect(isFileUnchanged(stored(), observed)).toBe(true)
  })

  it('is changed when the file is not in the DB yet', () => {
    expect(isFileUnchanged(undefined, observed)).toBe(false)
  })

  it('is changed when the size differs, even with an old mtime (in-place upgrade, #124)', () => {
    expect(isFileUnchanged(stored({ sizeBytes: SIZE + 1n }), observed)).toBe(false)
  })

  it('is changed when the stored size is unknown', () => {
    expect(isFileUnchanged(stored({ sizeBytes: null }), observed)).toBe(false)
  })

  it('is changed when the file was modified after the last probe', () => {
    expect(isFileUnchanged(stored(), { ...observed, mtimeMs: SCANNED_AT.getTime() + 1 })).toBe(false)
  })

  it('is changed when no duration is stored, so the #108 backfill still runs', () => {
    expect(isFileUnchanged(stored({ durationS: null }), observed)).toBe(false)
  })
})

describe('isMovieFolderUnchanged', () => {
  const a = { path: '/m/Film (2000)/Film (2000) - cd1.mkv', ...observed }
  const b = { path: '/m/Film (2000)/Film (2000) - cd2.mkv', ...observed }

  it('skips a folder whose files are all unchanged and owned by one movie', () => {
    const stamps = new Map([[a.path, stored({ movieId: 'm1' })], [b.path, stored({ movieId: 'm1' })]])
    expect(isMovieFolderUnchanged([a, b], stamps)).toBe(true)
  })

  it('does not skip when one file is new', () => {
    const stamps = new Map([[a.path, stored({ movieId: 'm1' })]])
    expect(isMovieFolderUnchanged([a, b], stamps)).toBe(false)
  })

  it('does not skip when the files belong to different movies (needs re-parenting)', () => {
    const stamps = new Map([[a.path, stored({ movieId: 'm1' })], [b.path, stored({ movieId: 'm2' })]])
    expect(isMovieFolderUnchanged([a, b], stamps)).toBe(false)
  })

  it('does not skip an empty folder', () => {
    expect(isMovieFolderUnchanged([], new Map())).toBe(false)
  })
})
