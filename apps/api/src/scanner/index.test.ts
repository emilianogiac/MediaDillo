import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock all collaborators before importing the module under test
vi.mock('./walker.js', () => ({ walkRoot: vi.fn(), walkMovieFolders: vi.fn() }))
vi.mock('./filename-parser.js', () => ({ parseFilename: vi.fn() }))
vi.mock('./ffprobe.js', () => ({ extractTechSpecs: vi.fn() }))
vi.mock('./stale-detector.js', () => ({ detectStaleFiles: vi.fn() }))
vi.mock('./db-sync.js', () => ({
  syncMovieFile: vi.fn(),
  syncEpisodeFile: vi.fn(),
  syncMovieFolder: vi.fn(),
  pruneOrphanedFiles: vi.fn(),
  writeScanLog: vi.fn(),
}))
vi.mock('@mediadillo/db', () => ({
  prisma: {
    scanRoot: { findFirst: vi.fn(), create: vi.fn() },
    episodeFile: { findMany: vi.fn() },
    movieFile: { findMany: vi.fn() },
  },
}))

import { runScan } from './index.js'
import { walkRoot, walkMovieFolders } from './walker.js'
import { parseFilename } from './filename-parser.js'
import { extractTechSpecs } from './ffprobe.js'
import { detectStaleFiles } from './stale-detector.js'
import { syncMovieFile, syncEpisodeFile, syncMovieFolder, pruneOrphanedFiles, writeScanLog } from './db-sync.js'
import { prisma } from '@mediadillo/db'

const mockWalkRoot = vi.mocked(walkRoot)
const mockWalkMovieFolders = vi.mocked(walkMovieFolders)
const mockParseFilename = vi.mocked(parseFilename)
const mockExtractTechSpecs = vi.mocked(extractTechSpecs)
const mockDetectStaleFiles = vi.mocked(detectStaleFiles)
const mockSyncMovieFile = vi.mocked(syncMovieFile)
const mockSyncMovieFolder = vi.mocked(syncMovieFolder)
const mockPruneOrphanedFiles = vi.mocked(pruneOrphanedFiles)
const mockSyncEpisodeFile = vi.mocked(syncEpisodeFile)
const mockWriteScanLog = vi.mocked(writeScanLog)
const mockEpisodeFileFindMany = (prisma as unknown as { episodeFile: { findMany: ReturnType<typeof vi.fn> } }).episodeFile.findMany
const mockMovieFileFindMany = (prisma as unknown as { movieFile: { findMany: ReturnType<typeof vi.fn> } }).movieFile.findMany
const mockScanRoot = prisma.scanRoot as unknown as {
  findFirst: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
}

const FAKE_SCAN_ROOT = { id: 'root-1', path: '/mnt/nas', label: 'NAS', type: 'movies' as const }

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

function makeWalkedFile(filePath: string) {
  return {
    path: filePath,
    parentFolder: '',
    sizeBytes: BigInt(1_000_000_000),
    mtimeMs: Date.now(),
  }
}

async function* asyncOf<T>(...items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item
}

beforeEach(() => {
  vi.clearAllMocks()
  mockScanRoot.findFirst.mockResolvedValue(FAKE_SCAN_ROOT)
  mockScanRoot.create.mockResolvedValue(FAKE_SCAN_ROOT)
  mockExtractTechSpecs.mockResolvedValue(FAKE_TECH_SPECS)
  mockDetectStaleFiles.mockResolvedValue([])
  mockWriteScanLog.mockResolvedValue('log-1')
  mockSyncMovieFile.mockResolvedValue('added')
  mockSyncMovieFolder.mockResolvedValue({ added: 0, changed: 0, removed: 0 })
  mockPruneOrphanedFiles.mockResolvedValue(0)
  mockSyncEpisodeFile.mockResolvedValue('added')
  mockWalkMovieFolders.mockReturnValue(asyncOf())
  mockEpisodeFileFindMany.mockResolvedValue([])
  mockMovieFileFindMany.mockResolvedValue([])
})

describe('runScan — scan root type routing', () => {
  it('calls syncMovieFolder (not syncEpisodeFile) for a movies root', async () => {
    const folderPath = '/mnt/nas/The Godfather (1972)'
    const file = makeWalkedFile('/mnt/nas/The Godfather (1972)/The Godfather (1972).mkv')
    mockWalkMovieFolders.mockReturnValue(asyncOf({ folderPath, files: [file] }))
    mockSyncMovieFolder.mockResolvedValue({ added: 1, changed: 0, removed: 0 })

    const summary = await runScan([{ path: '/mnt/nas', label: 'Movies', type: 'movies' }])

    expect(mockSyncMovieFolder).toHaveBeenCalledOnce()
    expect(mockSyncEpisodeFile).not.toHaveBeenCalled()
    expect(summary.filesAdded).toBe(1)
  })

  it('routes a TV episode to syncEpisodeFile when scan root is tv', async () => {
    const filePath = '/mnt/nas/tv/Breaking Bad/Season 01/Breaking Bad - S01E01.mkv'
    mockWalkRoot.mockReturnValue(asyncOf(makeWalkedFile(filePath)))
    mockParseFilename.mockReturnValue({
      type: 'tv',
      show: 'Breaking Bad',
      year: null,
      season: 1,
      episodes: [1],
      episodeTitle: 'Pilot',
    })

    await runScan([{ path: '/mnt/nas/tv', label: 'TV', type: 'tv' }])

    expect(mockSyncEpisodeFile).toHaveBeenCalledOnce()
    expect(mockSyncMovieFile).not.toHaveBeenCalled()
  })

  it('skips a file in a TV root that the parser cannot classify as TV', async () => {
    // File has no S/E pattern → parser returns movie type, TV root skips it
    const filePath = '/mnt/nas/tv/Breaking Bad/Season 01/Breaking Bad - Pilot.mkv'
    mockWalkRoot.mockReturnValue(asyncOf(makeWalkedFile(filePath)))
    mockParseFilename.mockReturnValue({ type: 'movie', title: 'Breaking Bad - Pilot', year: null, edition: null })

    await runScan([{ path: '/mnt/nas/tv', label: 'TV', type: 'tv' }])

    expect(mockSyncMovieFile).not.toHaveBeenCalled()
    expect(mockSyncEpisodeFile).not.toHaveBeenCalled()
  })

  it('counts added files correctly across a mixed-valid TV scan', async () => {
    const ep1 = '/mnt/nas/tv/Breaking Bad/Season 01/Breaking Bad - S01E01.mkv'
    const ep2 = '/mnt/nas/tv/Breaking Bad/Season 01/Breaking Bad - S01E02.mkv'
    const unrecognised = '/mnt/nas/tv/Breaking Bad/Season 01/Featurette.mkv'

    mockWalkRoot.mockReturnValue(asyncOf(
      makeWalkedFile(ep1),
      makeWalkedFile(ep2),
      makeWalkedFile(unrecognised),
    ))
    mockParseFilename
      .mockReturnValueOnce({ type: 'tv', show: 'Breaking Bad', year: null, season: 1, episodes: [1], episodeTitle: 'Pilot' })
      .mockReturnValueOnce({ type: 'tv', show: 'Breaking Bad', year: null, season: 1, episodes: [2], episodeTitle: 'Cat\'s in the Bag' })
      .mockReturnValueOnce({ type: 'movie', title: 'Featurette', year: null, edition: null }) // no S/E pattern → skipped

    mockSyncEpisodeFile.mockResolvedValue('added')

    const summary = await runScan([{ path: '/mnt/nas/tv', label: 'TV', type: 'tv' }])

    expect(mockSyncEpisodeFile).toHaveBeenCalledTimes(2)
    expect(mockSyncMovieFile).not.toHaveBeenCalled()
    expect(summary.filesAdded).toBe(2)
  })
})

describe('runScan — incremental skip of unchanged files (issue #135)', () => {
  const TV_ROOT = { path: '/mnt/nas/tv', label: 'TV', type: 'tv' as const }
  const MOVIE_ROOT = { path: '/mnt/nas', label: 'Movies', type: 'movies' as const }
  const EP = '/mnt/nas/tv/Fire Country (2022)/Season 01/Fire Country - S01E01.mkv'
  const OLD_MTIME = Date.now() - 7 * 86_400_000
  const storedRow = (path: string, extra: Record<string, unknown> = {}) => ({
    path, sizeBytes: BigInt(1_000_000_000), scannedAt: new Date(), durationS: 2700, ...extra,
  })
  const tvParse = { type: 'tv' as const, show: 'Fire Country', year: null, season: 1, episodes: [1], episodeTitle: null }

  it('does not probe or sync a TV file unchanged since the last scan', async () => {
    mockEpisodeFileFindMany.mockResolvedValue([storedRow(EP)])
    mockWalkRoot.mockReturnValue(asyncOf({ ...makeWalkedFile(EP), mtimeMs: OLD_MTIME }))
    mockParseFilename.mockReturnValue(tvParse)

    await runScan([TV_ROOT])

    expect(mockExtractTechSpecs).not.toHaveBeenCalled()
    expect(mockSyncEpisodeFile).not.toHaveBeenCalled()
  })

  it('still counts a skipped file as seen, so prune keeps it', async () => {
    mockEpisodeFileFindMany.mockResolvedValue([storedRow(EP)])
    mockWalkRoot.mockReturnValue(asyncOf({ ...makeWalkedFile(EP), mtimeMs: OLD_MTIME }))

    await runScan([TV_ROOT])

    // Prune is gated on a real fs.access; the stale detector gets the same seen-set.
    const seen = mockDetectStaleFiles.mock.calls[0]?.[1] as Set<string>
    expect(seen.has(EP)).toBe(true)
  })

  it('probes a TV file whose size changed', async () => {
    mockEpisodeFileFindMany.mockResolvedValue([storedRow(EP, { sizeBytes: BigInt(5) })])
    mockWalkRoot.mockReturnValue(asyncOf({ ...makeWalkedFile(EP), mtimeMs: OLD_MTIME }))
    mockParseFilename.mockReturnValue(tvParse)

    await runScan([TV_ROOT])

    expect(mockExtractTechSpecs).toHaveBeenCalledOnce()
    expect(mockSyncEpisodeFile).toHaveBeenCalledOnce()
  })

  it('re-probes everything with force, without loading stamps', async () => {
    mockEpisodeFileFindMany.mockResolvedValue([storedRow(EP)])
    mockWalkRoot.mockReturnValue(asyncOf({ ...makeWalkedFile(EP), mtimeMs: OLD_MTIME }))
    mockParseFilename.mockReturnValue(tvParse)

    await runScan([TV_ROOT], { force: true })

    expect(mockEpisodeFileFindMany).not.toHaveBeenCalled()
    expect(mockSyncEpisodeFile).toHaveBeenCalledOnce()
  })

  it('skips a movie folder whose files are all unchanged', async () => {
    const file = '/mnt/nas/The Godfather (1972)/The Godfather (1972).mkv'
    mockMovieFileFindMany.mockResolvedValue([storedRow(file, { movieId: 'm1' })])
    mockWalkMovieFolders.mockReturnValue(asyncOf({
      folderPath: '/mnt/nas/The Godfather (1972)',
      files: [{ ...makeWalkedFile(file), mtimeMs: OLD_MTIME }],
    }))

    await runScan([MOVIE_ROOT])

    expect(mockSyncMovieFolder).not.toHaveBeenCalled()
  })

  it('syncs a movie folder that gained a new file', async () => {
    const file = '/mnt/nas/The Godfather (1972)/The Godfather (1972).mkv'
    const extra = '/mnt/nas/The Godfather (1972)/The Godfather (1972) {edition-Extended}.mkv'
    mockMovieFileFindMany.mockResolvedValue([storedRow(file, { movieId: 'm1' })])
    mockWalkMovieFolders.mockReturnValue(asyncOf({
      folderPath: '/mnt/nas/The Godfather (1972)',
      files: [{ ...makeWalkedFile(file), mtimeMs: OLD_MTIME }, makeWalkedFile(extra)],
    }))

    await runScan([MOVIE_ROOT])

    expect(mockSyncMovieFolder).toHaveBeenCalledOnce()
  })
})
