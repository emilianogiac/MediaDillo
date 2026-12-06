import { describe, it, expect, vi, beforeEach } from 'vitest'
import path from 'node:path'

// All collaborators must be mocked before importing the module under test
vi.mock('./artwork-detector.js', () => ({ detectLocalArtwork: vi.fn() }))
vi.mock('./nfo-parser.js', () => ({
  parseMovieNfo: vi.fn(),
  parseShowNfo: vi.fn(),
  parseEpisodeNfo: vi.fn(),
}))
vi.mock('./filename-parser.js', () => ({
  parseMovieFolderName: vi.fn(),
  parseFilename: vi.fn(),
  detect3DFormat: vi.fn(),
}))
vi.mock('./ffprobe.js', () => ({ extractTechSpecs: vi.fn() }))
vi.mock('@mediadillo/db', () => ({
  prisma: {
    tvShow: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    season: { findFirst: vi.fn(), create: vi.fn(), aggregate: vi.fn() },
    episode: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    episodeFile: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
  MediaType: { movie: 'movie', tv: 'tv' },
  CreditRole: { director: 'director', cast: 'cast' },
}))

import { syncEpisodeFile } from './db-sync.js'
import { detectLocalArtwork } from './artwork-detector.js'
import { parseShowNfo, parseEpisodeNfo } from './nfo-parser.js'
import { detect3DFormat } from './filename-parser.js'
import { prisma } from '@mediadillo/db'

// Typed references to mocked Prisma models
const mockTvShow = prisma.tvShow as unknown as {
  findFirst: ReturnType<typeof vi.fn>
  findUnique: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
}
const mockSeason = prisma.season as unknown as {
  findFirst: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
  aggregate: ReturnType<typeof vi.fn>
}
const mockEpisode = prisma.episode as unknown as {
  findFirst: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  count: ReturnType<typeof vi.fn>
}
const mockEpisodeFile = prisma.episodeFile as unknown as {
  findFirst: ReturnType<typeof vi.fn>
  findUnique: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
}

const FAKE_SHOW = { id: 'show-1', title: 'Breaking Bad', year: 2008, tmdbId: null, tvdbId: null, overview: null, rating: null, genres: [], posterDownloaded: false, backdropDownloaded: false, ownedEpisodes: 0 }
const FAKE_SEASON = { id: 'season-1', showId: 'show-1', seasonNumber: 1 }
const FAKE_EPISODE = { id: 'episode-1', seasonId: 'season-1', episodeNumber: 1, title: null, airDate: null, status: 'owned' }
// sizeBytes must match makeScannedFile()'s default: since #124 a size difference
// is itself a re-probe trigger, so a mismatched fixture is a *changed* file.
const FAKE_EPISODE_FILE = { id: 'ef-1', episodeId: 'episode-1', path: '/tv/Breaking Bad/Season 1/S01E01.mkv', scannedAt: new Date(0), sizeBytes: BigInt(1_000_000_000), durationS: 1320 }

const FAKE_TECH_SPECS = {
  durationS: 1320,
  videoCodec: 'H.264',
  videoResolution: '1080p',
  videoQualityTier: '1080p',
  hdr: false,
  audioCodec: 'AAC',
  audioChannels: '2.0',
  audioQualityTier: 'stereo',
}

function makeScannedFile(filePath: string, overrides: Partial<{ show: string; year: number | null; season: number; episodes: number[]; episodeTitle: string | null }> = {}) {
  return {
    path: filePath,
    sizeBytes: BigInt(1_000_000_000),
    mtimeMs: Date.now(),
    parsed: {
      type: 'tv' as const,
      show: overrides.show ?? 'Breaking Bad',
      year: overrides.year ?? null,
      season: overrides.season ?? 1,
      episodes: overrides.episodes ?? [1],
      episodeTitle: overrides.episodeTitle ?? null,
    },
    techSpecs: FAKE_TECH_SPECS,
  }
}

beforeEach(() => {
  vi.clearAllMocks()

  // recalculateShowCounts() sums Season.episodeCount (#120); without a shape here
  // every sync path throws on `_sum`.
  mockSeason.aggregate.mockResolvedValue({ _sum: { episodeCount: 0 } })

  // Default artwork: nothing found
  vi.mocked(detectLocalArtwork).mockResolvedValue({ hasPoster: false, hasBackdrop: false })
  // Default NFO: nothing found
  vi.mocked(parseShowNfo).mockResolvedValue(null)
  vi.mocked(parseEpisodeNfo).mockResolvedValue(null)
  vi.mocked(detect3DFormat).mockReturnValue(null)

  // Default DB state: nothing exists yet
  mockTvShow.findFirst.mockResolvedValue(null)
  mockTvShow.findUnique.mockResolvedValue(null)
  mockTvShow.create.mockResolvedValue(FAKE_SHOW)
  mockTvShow.update.mockResolvedValue(FAKE_SHOW)

  mockSeason.findFirst.mockResolvedValue(null)
  mockSeason.create.mockResolvedValue(FAKE_SEASON)

  mockEpisode.findFirst.mockResolvedValue(null)
  mockEpisode.create.mockResolvedValue(FAKE_EPISODE)
  mockEpisode.update.mockResolvedValue(FAKE_EPISODE)
  mockEpisode.count.mockResolvedValue(0)

  mockEpisodeFile.findFirst.mockResolvedValue(null)
  mockEpisodeFile.findUnique.mockResolvedValue(null)
  mockEpisodeFile.create.mockResolvedValue(FAKE_EPISODE_FILE)
  mockEpisodeFile.update.mockResolvedValue(FAKE_EPISODE_FILE)
})

// ---------------------------------------------------------------------------
// Bug 1: showFolder derivation — episode directly in show folder (no Season/)
// ---------------------------------------------------------------------------
describe('syncEpisodeFile — showFolder derivation', () => {
  it('uses fileDir (1 level up) as showFolder when episode is directly in the show folder', async () => {
    // Structure: /tv/Breaking Bad/S01E01.mkv — no Season subfolder
    const filePath = '/tv/Breaking Bad/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    await syncEpisodeFile(file, '/tv')

    // detectLocalArtwork should be called with /tv/Breaking Bad, NOT /tv
    const artworkCall = vi.mocked(detectLocalArtwork).mock.calls[0]
    expect(artworkCall?.[0]).toBe('/tv/Breaking Bad')

    // parseShowNfo should also look in /tv/Breaking Bad
    const nfoCall = vi.mocked(parseShowNfo).mock.calls[0]
    expect(nfoCall?.[0]).toBe('/tv/Breaking Bad')
  })

  it('uses twoUp (2 levels up) as showFolder for the standard Season subfolder structure', async () => {
    // Structure: /tv/Breaking Bad/Season 1/S01E01.mkv — standard layout
    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    await syncEpisodeFile(file, '/tv')

    // detectLocalArtwork should be called with /tv/Breaking Bad (2 levels up)
    const artworkCall = vi.mocked(detectLocalArtwork).mock.calls[0]
    expect(artworkCall?.[0]).toBe('/tv/Breaking Bad')

    const nfoCall = vi.mocked(parseShowNfo).mock.calls[0]
    expect(nfoCall?.[0]).toBe('/tv/Breaking Bad')
  })

  it('falls back to twoUp when no scanRootPath is provided (backward compat)', async () => {
    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    await syncEpisodeFile(file) // no scanRootPath

    const artworkCall = vi.mocked(detectLocalArtwork).mock.calls[0]
    // Without scanRootPath: twoUp = /tv/Breaking Bad — correct for standard layout
    expect(artworkCall?.[0]).toBe('/tv/Breaking Bad')
  })
})

// ---------------------------------------------------------------------------
// Bug 2: folder-anchored TvShow lookup prevents duplicate creation
// ---------------------------------------------------------------------------
describe('syncEpisodeFile — TvShow deduplication via folder anchor', () => {
  it('reuses an existing TvShow found via showFolder anchor, even if title would not match', async () => {
    // Scenario: first episode was synced with title "Breaking Bad" (no year),
    // second episode filename yields "Breaking Bad 2008" — but the folder anchor
    // should find the existing show and skip title-based lookup entirely.
    const showId = 'show-existing'
    const existingShow = { ...FAKE_SHOW, id: showId, title: 'Breaking Bad' }

    // Simulate an existing EpisodeFile under the show folder
    mockEpisodeFile.findFirst.mockResolvedValue({
      episode: { season: { showId } },
    })
    mockTvShow.findUnique.mockResolvedValue(existingShow)

    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad 2008 S01E02.mkv'
    const file = makeScannedFile(filePath, { show: 'Breaking Bad 2008', year: 2008 })

    await syncEpisodeFile(file, '/tv')

    // The folder anchor findFirst call must include the show folder path prefix
    expect(mockEpisodeFile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          path: expect.objectContaining({ startsWith: '/tv/Breaking Bad' + path.sep }),
        }),
      }),
    )

    // TvShow.create must NOT be called — we reused the existing show
    expect(mockTvShow.create).not.toHaveBeenCalled()

    // TvShow was loaded via findUnique (the anchor path), not created
    expect(mockTvShow.findUnique).toHaveBeenCalledWith({ where: { id: showId } })
  })

  it('falls back to title-based lookup when no EpisodeFile exists under the show folder yet', async () => {
    // First file for this show: folder anchor finds nothing, title lookup also finds nothing → create
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(null)
    mockTvShow.create.mockResolvedValue(FAKE_SHOW)

    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    const result = await syncEpisodeFile(file, '/tv')

    expect(mockTvShow.create).toHaveBeenCalledOnce()
    expect(result).toBe('added')
  })

  it('uses title-based lookup when folder anchor returns nothing and title matches an existing show', async () => {
    // Folder anchor misses (no prior files), but title lookup finds the show.
    // This handles the case where shows are enriched/renamed after first scan.
    const existingShow = { ...FAKE_SHOW, title: 'Breaking Bad' }
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(existingShow)

    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    await syncEpisodeFile(file, '/tv')

    expect(mockTvShow.create).not.toHaveBeenCalled()
    expect(mockTvShow.findFirst).toHaveBeenCalled()
  })

  it('reattaches to the matched show by NFO tmdbId when the folder has no files and the NFO title differs', async () => {
    // A NAS dropout pruned every file under the folder; the NFO says "Dexter New Blood (2021)"
    // but the matched record is titled "Dexter: New Blood". Must not create a duplicate.
    const matched = { ...FAKE_SHOW, id: 'matched', title: 'Dexter: New Blood', tmdbId: 131927 }
    vi.mocked(parseShowNfo).mockResolvedValue({ title: 'Dexter New Blood (2021)', tmdbId: 131927, tvdbId: 412366 } as Awaited<ReturnType<typeof parseShowNfo>>)
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
      args.where['tmdbId'] === 131927 ? matched : null)

    await syncEpisodeFile(makeScannedFile('/tv/Dexter New Blood (2021)/Season 01/Dexter New Blood - S01E01.mkv'), '/tv')

    expect(mockTvShow.create).not.toHaveBeenCalled()
    expect(mockTvShow.findFirst).toHaveBeenCalledWith({ where: { tmdbId: 131927 }, orderBy: { createdAt: 'asc' } })
    expect(mockSeason.findFirst).toHaveBeenCalledWith({ where: { showId: 'matched', seasonNumber: expect.any(Number) } })
  })

  it('falls back to NFO tvdbId when the tmdbId finds no show', async () => {
    const matched = { ...FAKE_SHOW, id: 'tvdb-only', tmdbId: null, tvdbId: 74492 }
    vi.mocked(parseShowNfo).mockResolvedValue({ title: 'Benny Hill', tmdbId: null, tvdbId: 74492 } as unknown as Awaited<ReturnType<typeof parseShowNfo>>)
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
      args.where['tvdbId'] === 74492 ? matched : null)

    await syncEpisodeFile(makeScannedFile('/tv/Benny Hill/Season 01/Benny Hill - S01E01.mkv'), '/tv')

    expect(mockTvShow.create).not.toHaveBeenCalled()
  })

  it('returns added for a brand-new episode file', async () => {
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockEpisodeFile.findUnique.mockResolvedValue(null)

    const filePath = '/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'
    const file = makeScannedFile(filePath)

    const result = await syncEpisodeFile(file, '/tv')
    expect(result).toBe('added')
    expect(mockEpisodeFile.create).toHaveBeenCalledOnce()
  })

  it('returns unchanged for an existing file with no mtime change', async () => {
    const oldScannedAt = new Date(Date.now() - 10_000)
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(FAKE_SHOW)
    mockEpisodeFile.findUnique.mockResolvedValue({
      ...FAKE_EPISODE_FILE,
      scannedAt: new Date(Date.now() + 99_999), // future → mtime appears unchanged
    })

    const file = makeScannedFile('/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv')
    // mtimeMs older than scannedAt
    file.mtimeMs = oldScannedAt.getTime()

    const result = await syncEpisodeFile(file, '/tv')
    expect(result).toBe('unchanged')
    expect(mockEpisodeFile.update).not.toHaveBeenCalled()
  })

  it('persists the probed duration on a newly added file', async () => {
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(FAKE_SHOW)
    mockEpisodeFile.findUnique.mockResolvedValue(null)

    await syncEpisodeFile(makeScannedFile('/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'), '/tv')

    expect(mockEpisodeFile.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ durationS: 1320 }) }),
    )
  })

  it('rewrites an otherwise-unchanged row whose duration is still NULL (issue #108)', async () => {
    const oldScannedAt = new Date(Date.now() - 10_000)
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(FAKE_SHOW)
    mockEpisodeFile.findUnique.mockResolvedValue({
      ...FAKE_EPISODE_FILE,
      durationS: null,
      scannedAt: new Date(Date.now() + 99_999),
    })

    const file = makeScannedFile('/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv')
    file.mtimeMs = oldScannedAt.getTime()

    const result = await syncEpisodeFile(file, '/tv')
    expect(result).toBe('changed')
    expect(mockEpisodeFile.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ durationS: 1320 }) }),
    )
  })

  it('leaves an unchanged row alone when the probe cannot read a duration', async () => {
    const oldScannedAt = new Date(Date.now() - 10_000)
    mockEpisodeFile.findFirst.mockResolvedValue(null)
    mockTvShow.findFirst.mockResolvedValue(FAKE_SHOW)
    mockEpisodeFile.findUnique.mockResolvedValue({
      ...FAKE_EPISODE_FILE,
      durationS: null,
      scannedAt: new Date(Date.now() + 99_999),
    })

    const file = {
      ...makeScannedFile('/tv/Breaking Bad/Season 1/Breaking Bad S01E01.mkv'),
      mtimeMs: oldScannedAt.getTime(),
      techSpecs: { ...FAKE_TECH_SPECS, durationS: null },
    }

    expect(await syncEpisodeFile(file, '/tv')).toBe('unchanged')
    expect(mockEpisodeFile.update).not.toHaveBeenCalled()
  })
})

/**
 * Issue #124 — an in-place quality upgrade kept the old tech specs. A release that
 * preserves the source timestamp has an mtime OLDER than the previous scan, so the
 * mtime trigger is false and every other trigger matches an already-correct row.
 * Byte size is the signal that is always present; before the fix it was written on
 * update but never consulted, so `Mayday (2026)` stayed 720p forever.
 */
describe('syncEpisodeFile — re-probe triggers (issue #124)', () => {
  const PATH = '/tv/Breaking Bad/Season 1/Breaking Bad - S01E01.mkv'

  function existingFile(over: Record<string, unknown> = {}) {
    return {
      id: 'ef-1',
      // must match the episode the sync resolves, or `wrongEpisode` fires and the
      // test exercises the reparent branch instead of the re-probe triggers.
      episodeId: 'episode-1',
      path: PATH,
      sizeBytes: BigInt(1_000_000_000),
      multiEpisodeEnd: null,
      threeD: null,
      durationS: 2700,
      videoCodec: FAKE_TECH_SPECS.videoCodec,
      // one hour AFTER the file's mtime, so the mtime trigger cannot fire
      scannedAt: new Date(Date.now() + 3_600_000),
      ...over,
    }
  }

  it('re-probes when the size changed even though the mtime is older than the last scan', async () => {
    mockEpisodeFile.findUnique.mockResolvedValue(existingFile())
    const file = makeScannedFile(PATH)
    file.sizeBytes = BigInt(5_344_672_117) // the 1080p replacement

    const outcome = await syncEpisodeFile(file, '/tv')

    expect(outcome).toBe('changed')
    expect(mockEpisodeFile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sizeBytes: BigInt(5_344_672_117) }),
      }),
    )
  })

  it('leaves an unchanged file alone when size and mtime both match', async () => {
    mockEpisodeFile.findUnique.mockResolvedValue(existingFile())
    const file = makeScannedFile(PATH)
    file.sizeBytes = BigInt(1_000_000_000)

    expect(await syncEpisodeFile(file, '/tv')).toBe('unchanged')
    expect(mockEpisodeFile.update).not.toHaveBeenCalled()
  })

  it('re-probes when the stored size is null', async () => {
    mockEpisodeFile.findUnique.mockResolvedValue(existingFile({ sizeBytes: null }))
    const file = makeScannedFile(PATH)

    expect(await syncEpisodeFile(file, '/tv')).toBe('changed')
  })
})
