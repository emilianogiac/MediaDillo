import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../activity/log.js', () => ({ logActivity: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../shows/counts.js', () => ({ recalculateShowCounts: vi.fn().mockResolvedValue({ owned: 0, total: 0 }) }))
vi.mock('@mediadillo/db', () => ({
  MediaType: {},
  CreditRole: {},
  prisma: {
    episodeFile: { findMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
    episode: { update: vi.fn(), findMany: vi.fn() },
    tvShow: { findMany: vi.fn() },
    season: { findFirst: vi.fn() },
  },
}))

import { prisma } from '@mediadillo/db'
import { pruneOrphanedFiles } from './db-sync.js'

/**
 * Issue #138 — prune deletes a record only when its file is provably gone, never just
 * because the walk failed to see it.
 */

const db = prisma as unknown as {
  episodeFile: { findMany: ReturnType<typeof vi.fn>; deleteMany: ReturnType<typeof vi.fn>; count: ReturnType<typeof vi.fn> }
  episode: { update: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> }
  tvShow: { findMany: ReturnType<typeof vi.fn> }
}

const tmpRoot = path.join(process.cwd(), 'tmp', 'prune-test')
let root: string

beforeAll(async () => {
  await fs.mkdir(tmpRoot, { recursive: true })
})

beforeEach(async () => {
  vi.clearAllMocks()
  root = await fs.mkdtemp(path.join(tmpRoot, path.sep))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  db.episodeFile.count.mockResolvedValue(0)
  db.episode.findMany.mockResolvedValue([])
  db.tvShow.findMany.mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pruneOrphanedFiles (tv) — only provably missing files are pruned', () => {
  it('prunes an unseen file that is gone, keeps an unseen file still on disk', async () => {
    const present = path.join(root, 'Don Matteo (2000)', 'Season 01', 'Don Matteo - S01E01.mkv')
    await fs.mkdir(path.dirname(present), { recursive: true })
    await fs.writeFile(present, 'x')
    const gone = path.join(root, 'Don Matteo (2000)', 'Season 01', 'Don Matteo - S01E02.mkv')
    db.episodeFile.findMany.mockResolvedValue([
      { id: 'f-present', path: present, episodeId: 'e1' },
      { id: 'f-gone', path: gone, episodeId: 'e2' },
    ])

    // The walk saw nothing — as during the 2026-12-06 dropout
    await pruneOrphanedFiles('root-1', root, 'tv', new Set())

    expect(db.episodeFile.deleteMany).toHaveBeenCalledOnce()
    expect(db.episodeFile.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['f-gone'] } } })
  })

  it('prunes nothing under a directory the walk could not read', async () => {
    const deadDir = path.join(root, 'Elementary (2012)')
    db.episodeFile.findMany.mockResolvedValue([
      { id: 'f1', path: path.join(deadDir, 'Season 01', 'Elementary - S01E01.mkv'), episodeId: 'e1' },
    ])

    await pruneOrphanedFiles('root-1', root, 'tv', new Set(), [deadDir])

    expect(db.episodeFile.deleteMany).not.toHaveBeenCalled()
  })
})
