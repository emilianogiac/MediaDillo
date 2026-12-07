import { prisma } from '@mediadillo/db'

/** What the DB remembers about a file from the scan that last probed it. */
export interface StoredFileStamp {
  sizeBytes: bigint | null
  scannedAt: Date
  durationS: number | null
  /** Owning movie — only populated for movie roots. */
  movieId?: string
}

/** What the walk observed on disk this time round. */
export interface ObservedFileStamp {
  sizeBytes: bigint
  mtimeMs: number
}

/**
 * True when a file is already in the DB exactly as it is on disk, so a scan can skip
 * ffprobe and the NFO/artwork reads for it (issue #135). Over SMB those reads dominate
 * scan time, at roughly 20 files a minute.
 *
 * - Size catches in-place replacements whose mtime predates the previous scan (#124).
 * - The mtime check catches a same-size rewrite after the last probe.
 * - A row without a duration still needs the #108 backfill, so it is never unchanged.
 */
export function isFileUnchanged(stored: StoredFileStamp | undefined, observed: ObservedFileStamp): boolean {
  if (!stored) return false
  if (stored.sizeBytes !== observed.sizeBytes) return false
  if (stored.scannedAt.getTime() < observed.mtimeMs) return false
  return stored.durationS !== null
}

function under(rootPath: string): string {
  return rootPath.endsWith('/') ? rootPath : rootPath + '/'
}

/** Stored stamps for every episode file under a TV scan root, keyed by path — one query per root. */
export async function loadEpisodeStamps(rootPath: string): Promise<Map<string, StoredFileStamp>> {
  const rows = await prisma.episodeFile.findMany({
    where: { path: { startsWith: under(rootPath) } },
    select: { path: true, sizeBytes: true, scannedAt: true, durationS: true },
  })
  return new Map(rows.map(({ path, ...stamp }) => [path, stamp]))
}

/** Stored stamps for every movie file under a movie scan root, keyed by path — one query per root. */
export async function loadMovieStamps(rootPath: string): Promise<Map<string, StoredFileStamp>> {
  const rows = await prisma.movieFile.findMany({
    where: { path: { startsWith: under(rootPath) } },
    select: { path: true, sizeBytes: true, scannedAt: true, durationS: true, movieId: true },
  })
  return new Map(rows.map(({ path, ...stamp }) => [path, stamp]))
}

/**
 * True when a whole movie folder can be skipped: every file is unchanged and all of
 * them already belong to the same movie. A folder whose files span movies still needs
 * the re-parenting that `syncMovieFolder` does.
 */
export function isMovieFolderUnchanged(
  files: Array<{ path: string } & ObservedFileStamp>,
  stamps: Map<string, StoredFileStamp>,
): boolean {
  if (files.length === 0) return false
  const owners = new Set<string | undefined>()
  for (const file of files) {
    const stored = stamps.get(file.path)
    if (!isFileUnchanged(stored, file)) return false
    owners.add(stored?.movieId)
  }
  return owners.size === 1 && !owners.has(undefined)
}
