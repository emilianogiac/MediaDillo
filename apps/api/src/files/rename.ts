import fs from 'node:fs/promises'
import path from 'node:path'
import { prisma, RenameTrigger } from '@mediadillo/db'
import { logActivity } from '../activity/log.js'
import {
  isSidecarFile,
  migrateSidecars,
  migrateEpisodeSidecars,
  migrateSeasonFolderLeftovers,
  removeIfEmpty,
  VIDEO_EXTENSIONS,
} from './sidecars.js'
import { pairSubtitles, type SubtitleRename } from './subtitles.js'

const RENAME_LOG_TTL_DAYS = 180

async function pruneExpiredRenameLogs(): Promise<void> {
  await prisma.renameLog.deleteMany({ where: { expiresAt: { lt: new Date() } } })
}
import {
  canonicalMovieFolderName,
  canonicalMovieFileName,
  canonicalSeasonFolderName,
  canonicalEpisodeFileName,
} from './naming.js'

export interface RenamePreviewItem {
  id: string
  type: 'movie-file' | 'episode-file' | 'show-folder'
  currentPath: string
  proposedPath: string
  needsRename: boolean
}

// ---------------------------------------------------------------------------
// Movie rename
// ---------------------------------------------------------------------------

export async function previewMovieRenames(movieIds?: string[]): Promise<RenamePreviewItem[]> {
  const movies = await prisma.movie.findMany({
    where: {
      status: 'owned',
      ...(movieIds && movieIds.length > 0 ? { id: { in: movieIds } } : {}),
    },
    include: { files: { orderBy: [{ sortOrder: 'asc' }, { path: 'asc' }] }, scanRoot: true },
  })

  const items: RenamePreviewItem[] = []

  for (const movie of movies) {
    if (!movie.scanRoot) continue

    const folderName = canonicalMovieFolderName(movie.title, movie.year)
    const folderPath = path.join(movie.scanRoot.path, folderName)

    // Count files per edition group; only groups with >1 file need part numbers
    const editionGroupSize = new Map<string | null, number>()
    for (const f of movie.files) {
      const key = f.edition ?? null
      editionGroupSize.set(key, (editionGroupSize.get(key) ?? 0) + 1)
    }
    const editionGroupIndex = new Map<string | null, number>()

    for (const file of movie.files) {
      const key = file.edition ?? null
      const groupIdx = editionGroupIndex.get(key) ?? 0
      editionGroupIndex.set(key, groupIdx + 1)
      const partNumber = (editionGroupSize.get(key) ?? 1) > 1 ? groupIdx + 1 : null
      const ext = path.extname(file.path)
      const fileName = canonicalMovieFileName(movie.title, movie.year, ext, partNumber, file.edition ?? null, file.threeD ?? null)
      const proposedPath = path.join(folderPath, fileName)

      items.push({
        id: file.id,
        type: 'movie-file',
        currentPath: file.path,
        proposedPath,
        needsRename: file.path !== proposedPath,
      })
    }
  }

  return items
}

export async function applyMovieRenames(
  fileIds: string[],
  trigger: RenameTrigger = RenameTrigger.manual,
): Promise<{ renamed: number; errors: string[] }> {
  await pruneExpiredRenameLogs()

  // Load files grouped by movie to resolve part numbers correctly
  const files = await prisma.movieFile.findMany({
    where: { id: { in: fileIds } },
    include: { movie: { include: { scanRoot: true, files: { orderBy: [{ sortOrder: 'asc' }, { path: 'asc' }] } } } },
  })

  let renamed = 0
  const errors: string[] = []

  // Pre-compute edition group sizes per movie (keyed by movieId+edition)
  const movieEditionGroupSize = new Map<string, Map<string | null, number>>()
  for (const file of files) {
    const { movie } = file
    if (!movieEditionGroupSize.has(movie.id)) {
      const sizeMap = new Map<string | null, number>()
      for (const f of movie.files) {
        const key = f.edition ?? null
        sizeMap.set(key, (sizeMap.get(key) ?? 0) + 1)
      }
      movieEditionGroupSize.set(movie.id, sizeMap)
    }
  }
  // Track how many files per edition group we've already renamed (to assign part numbers)
  const movieEditionGroupIndex = new Map<string, Map<string | null, number>>()

  for (const file of files) {
    const { movie } = file
    if (!movie.scanRoot) {
      errors.push(`${file.path}: no scan root`)
      continue
    }

    const folderName = canonicalMovieFolderName(movie.title, movie.year)
    const folderPath = path.join(movie.scanRoot.path, folderName)
    const ext = path.extname(file.path)
    const editionKey = file.edition ?? null
    const sizeMap = movieEditionGroupSize.get(movie.id)!
    if (!movieEditionGroupIndex.has(movie.id)) movieEditionGroupIndex.set(movie.id, new Map())
    const indexMap = movieEditionGroupIndex.get(movie.id)!
    const groupIdx = indexMap.get(editionKey) ?? 0
    indexMap.set(editionKey, groupIdx + 1)
    const partNumber = (sizeMap.get(editionKey) ?? 1) > 1 ? groupIdx + 1 : null
    const fileName = canonicalMovieFileName(movie.title, movie.year, ext, partNumber, file.edition ?? null, file.threeD ?? null)
    const proposedPath = path.join(folderPath, fileName)

    if (file.path === proposedPath) continue

    try {
      await fs.mkdir(folderPath, { recursive: true })
      await fs.rename(file.path, proposedPath)
      await prisma.movieFile.update({ where: { id: file.id }, data: { path: proposedPath } })
      const subtitles = await carryMovieSidecars(file.path, proposedPath, movie.files.length === 1)
      await logActivity({
        action: 'rename',
        movieId: movie.id,
        fromPath: file.path,
        toPath: proposedPath,
        detail: subtitles.length > 0 ? { trigger, subtitles: subtitles.map((s) => ({ from: s.from, to: s.to })) } : { trigger },
      })
      renamed++
    } catch (err) {
      errors.push(`${file.path}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return { renamed, errors }
}

/**
 * Brings a renamed movie file's sidecars along and pairs its subtitles with the new name.
 *
 * Same-folder renames need this too: a filename-only rename used to leave
 * `Old Name.ita.srt` behind (issue #142). `soleFile` lets subtitles named after another
 * release be claimed; a multi-part movie's folder holds subtitles for each part, so
 * there they are only matched by name.
 */
async function carryMovieSidecars(oldPath: string, newPath: string, soleFile: boolean): Promise<SubtitleRename[]> {
  const oldFolder = path.dirname(oldPath)
  const newFolder = path.dirname(newPath)
  const oldBase = path.basename(oldPath, path.extname(oldPath))
  const newBase = path.basename(newPath, path.extname(newPath))
  if (oldFolder !== newFolder) {
    await migrateSidecars(oldFolder, newFolder, oldBase, newBase)
  } else {
    await migrateEpisodeSidecars(oldFolder, newFolder, oldBase, newBase)
  }
  const { renamed, skipped } = await pairSubtitles(newFolder, newBase, { adoptStrays: soleFile })
  for (const s of skipped) console.warn(`[rename] subtitle ${s.from} not paired: ${s.to} already exists`)
  if (oldFolder !== newFolder) {
    // Only succeeds once every sidecar is recognised by isSidecarFile — an
    // unrecognised file keeps the directory non-empty (see issue #71).
    try { await fs.rmdir(oldFolder) } catch { /* non-empty or already gone */ }
  }
  return renamed
}

// ---------------------------------------------------------------------------
// Episode rename
// ---------------------------------------------------------------------------

export async function previewEpisodeRenames(showIds?: string[]): Promise<RenamePreviewItem[]> {
  const whereClause =
    showIds && showIds.length > 0
      ? { status: 'owned' as const, season: { show: { id: { in: showIds } } } }
      : { status: 'owned' as const }

  const episodes = await prisma.episode.findMany({
    where: whereClause,
    include: {
      files: { orderBy: { path: 'asc' } },
      season: { include: { show: true } },
    },
  })

  const items: RenamePreviewItem[] = []
  const emittedShowFolders = new Set<string>() // showId → already emitted

  for (const episode of episodes) {
    const { season } = episode
    const { show } = season
    const fileCount = episode.files.length

    episode.files.forEach((file, fileIdx) => {
      const partNumber = fileCount > 1 ? fileIdx + 1 : null
      const ext = path.extname(file.path)
      const currentSeasonDir = path.dirname(file.path)
      const currentShowDir = path.dirname(currentSeasonDir)
      const parentDir = path.dirname(currentShowDir)

      // Emit a show-folder rename item once per show
      if (!emittedShowFolders.has(show.id)) {
        emittedShowFolders.add(show.id)
        const canonicalShowDir = path.join(parentDir, canonicalMovieFolderName(show.title, show.year))
        if (currentShowDir !== canonicalShowDir) {
          items.push({
            id: show.id,
            type: 'show-folder',
            currentPath: currentShowDir,
            proposedPath: canonicalShowDir,
            needsRename: true,
          })
        }
      }

      const seasonFolder = canonicalSeasonFolderName(season.seasonNumber)
      const fileName = canonicalEpisodeFileName(
        show.title,
        season.seasonNumber,
        episode.episodeNumber,
        episode.title,
        ext,
        file.multiEpisodeEnd ?? null,
        partNumber,
      )
      const proposedPath = path.join(currentShowDir, seasonFolder, fileName)

      items.push({
        id: file.id,
        type: 'episode-file',
        currentPath: file.path,
        proposedPath,
        needsRename: file.path !== proposedPath,
      })
    })
  }

  return items
}

export async function previewEpisodeFileRenames(episodeFileIds: string[]): Promise<RenamePreviewItem[]> {
  if (episodeFileIds.length === 0) return []

  const files = await prisma.episodeFile.findMany({
    where: { id: { in: episodeFileIds } },
    include: {
      episode: {
        include: {
          files: { orderBy: { path: 'asc' } },
          season: { include: { show: true } },
        },
      },
    },
    orderBy: { path: 'asc' },
  })

  const items: RenamePreviewItem[] = []
  const emittedShowFolders = new Set<string>()

  for (const file of files) {
    const { episode } = file
    const { season } = episode
    const { show } = season

    const ext = path.extname(file.path)
    const currentSeasonDir = path.dirname(file.path)
    const currentShowDir = path.dirname(currentSeasonDir)
    const parentDir = path.dirname(currentShowDir)

    if (!emittedShowFolders.has(show.id)) {
      emittedShowFolders.add(show.id)
      const canonicalShowDir = path.join(parentDir, canonicalMovieFolderName(show.title, show.year))
      if (currentShowDir !== canonicalShowDir) {
        items.push({ id: show.id, type: 'show-folder', currentPath: currentShowDir, proposedPath: canonicalShowDir, needsRename: true })
      }
    }

    // Part number: position of this file among all files for this episode
    const allEpFiles = episode.files
    const fileCount = allEpFiles.length
    const fileIdx = allEpFiles.findIndex((f) => f.id === file.id)
    const partNumber = fileCount > 1 ? fileIdx + 1 : null

    const seasonFolder = canonicalSeasonFolderName(season.seasonNumber)
    const fileName = canonicalEpisodeFileName(
      show.title,
      season.seasonNumber,
      episode.episodeNumber,
      episode.title,
      ext,
      file.multiEpisodeEnd ?? null,
      partNumber,
    )
    const proposedPath = path.join(currentShowDir, seasonFolder, fileName)

    items.push({ id: file.id, type: 'episode-file', currentPath: file.path, proposedPath, needsRename: file.path !== proposedPath })
  }

  return items
}

export async function applyEpisodeRenames(
  fileIds: string[],
  showFolderItems?: RenamePreviewItem[],
): Promise<{ renamed: number; errors: string[] }> {
  let renamed = 0
  const errors: string[] = []

  // Track show folder remaps so episode file paths can be corrected below
  const showFolderMap = new Map<string, string>() // oldShowDir → newShowDir

  // Step 1: rename show folders first
  if (showFolderItems && showFolderItems.length > 0) {
    for (const item of showFolderItems) {
      if (item.currentPath === item.proposedPath) continue
      try {
        await fs.rename(item.currentPath, item.proposedPath)
        showFolderMap.set(item.currentPath, item.proposedPath)

        // Resolve showId for activity logging — derive from any episode file under this folder
        const anyFileForShow = await prisma.episodeFile.findFirst({
          where: { path: { startsWith: item.currentPath + '/' } },
          select: { episode: { select: { season: { select: { showId: true } } } } },
        })
        const showIdForLog = anyFileForShow?.episode.season.showId

        await logActivity({
          action: 'rename',
          ...(showIdForLog ? { showId: showIdForLog } : {}),
          fromPath: item.currentPath,
          toPath: item.proposedPath,
          detail: { type: 'folder' },
        })

        renamed++

        // Migrate show-level sidecars (poster, backdrop, tvshow.nfo) — already moved by folder rename
        // Update all EpisodeFile paths for this show in DB via prefix replacement
        const showDirOld = item.currentPath
        const showDirNew = item.proposedPath
        const affectedFiles = await prisma.episodeFile.findMany({
          where: { path: { startsWith: showDirOld + '/' } },
          select: { id: true, path: true },
        })
        for (const ef of affectedFiles) {
          const updatedPath = showDirNew + ef.path.slice(showDirOld.length)
          await prisma.episodeFile.update({ where: { id: ef.id }, data: { path: updatedPath } })
        }
      } catch (err) {
        errors.push(`folder ${item.currentPath}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  // Step 2: rename individual episode files
  const files = await prisma.episodeFile.findMany({
    where: { id: { in: fileIds } },
    include: {
      episode: {
        include: {
          files: { orderBy: { path: 'asc' } },
          season: { include: { show: true } },
        },
      },
    },
  })

  for (const file of files) {
    const { episode } = file
    const { season } = episode
    const { show } = season

    // File path may have been updated in step 1 — re-read from DB
    const currentPath = file.path
    const ext = path.extname(currentPath)
    const currentSeasonDir = path.dirname(currentPath)
    // Determine actual show dir after any folder rename
    let showDir = path.dirname(currentSeasonDir)
    // Apply remapping if this show dir was renamed
    for (const [old, updated] of showFolderMap) {
      if (showDir === old || showDir.startsWith(old + '/')) {
        showDir = updated + showDir.slice(old.length)
        break
      }
    }

    const seasonFolder = canonicalSeasonFolderName(season.seasonNumber)
    const allEpFiles = episode.files
    const fileCount = allEpFiles.length
    const fileIdx = allEpFiles.findIndex((f) => f.id === file.id)
    const partNumber = fileCount > 1 ? fileIdx + 1 : null
    const fileName = canonicalEpisodeFileName(
      show.title,
      season.seasonNumber,
      episode.episodeNumber,
      episode.title,
      ext,
      file.multiEpisodeEnd ?? null,
      partNumber,
    )
    const seasonPath = path.join(showDir, seasonFolder)
    const proposedPath = path.join(seasonPath, fileName)

    if (currentPath === proposedPath) continue

    try {
      await fs.mkdir(seasonPath, { recursive: true })
      await fs.rename(currentPath, proposedPath)
      await prisma.episodeFile.update({ where: { id: file.id }, data: { path: proposedPath } })

      // Carry this episode's sidecars across. The rename changes both the directory
      // (s01 -> Season 01) and the basename, so a .nfo/-thumb.jpg/.srt left behind is
      // orphaned and, for subtitles, silently stops pairing with the video (issue #82).
      await migrateEpisodeSidecars(
        currentSeasonDir,
        seasonPath,
        path.basename(currentPath, ext),
        path.basename(proposedPath, ext)
      )
      // Retire the old season folder once the last episode has left it, carrying the
      // season-level artwork (folder.jpg, season.nfo, season01-*.jpg) with it.
      if (currentSeasonDir !== seasonPath) {
        await migrateSeasonFolderLeftovers(currentSeasonDir, seasonPath)
        await removeIfEmpty(currentSeasonDir)
      }
      await logActivity({
        action: 'rename',
        showId: show.id,
        episodeId: episode.id,
        fromPath: currentPath,
        toPath: proposedPath,
        detail: { trigger: 'manual' },
      })
      renamed++
    } catch (err) {
      errors.push(`${currentPath}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return { renamed, errors }
}

// ---------------------------------------------------------------------------
// Stale file cleanup + sidecar patterns
// ---------------------------------------------------------------------------

export async function revertRenameLog(logId: string): Promise<{ ok: boolean; error?: string }> {
  const entry = await prisma.renameLog.findUnique({ where: { id: logId } })
  if (!entry) return { ok: false, error: 'Log entry not found' }
  if (!entry.fileId) return { ok: false, error: 'No file associated with this log entry' }

  const { fromPath, toPath, fileId, movieId } = entry

  try {
    await fs.access(toPath)
  } catch {
    return { ok: false, error: 'File not found at expected location — may have already been moved' }
  }

  try {
    await fs.mkdir(path.dirname(fromPath), { recursive: true })
    await fs.rename(toPath, fromPath)
    await prisma.movieFile.update({ where: { id: fileId }, data: { path: fromPath } })
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + RENAME_LOG_TTL_DAYS)
    await prisma.renameLog.create({
      data: { movieId, fileId, fromPath: toPath, toPath: fromPath, trigger: RenameTrigger.manual, expiresAt },
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function detectStaleFilesForMovie(movieId: string): Promise<string[]> {
  const movie = await prisma.movie.findUnique({
    where: { id: movieId },
    include: { files: true, scanRoot: true },
  })
  if (!movie?.scanRoot) return []

  const folderName = canonicalMovieFolderName(movie.title, movie.year)
  const folderPath = path.join(movie.scanRoot.path, folderName)

  let entries: string[]
  try {
    entries = await fs.readdir(folderPath)
  } catch {
    // try current folder of first file
    const firstFile = movie.files[0]
    if (!firstFile) return []
    const currentDir = path.dirname(firstFile.path)
    try {
      entries = await fs.readdir(currentDir)
    } catch {
      return []
    }
  }

  const ownedPaths = new Set(movie.files.map((f) => path.basename(f.path)))
  const stale: string[] = []

  for (const entry of entries) {
    // Use the same predicate the rename flow uses, so a file can never be both
    // migrated as a sidecar and proposed for deletion as stale. Previously this
    // checked KNOWN_FILENAMES/KNOWN_EXTENSIONS but not ARTWORK_SUFFIXES, so a
    // "<title>-logo.png" was migrated on rename and then flagged stale afterwards.
    if (isSidecarFile(entry)) continue
    if (ownedPaths.has(entry)) continue
    const ext = path.extname(entry).toLowerCase()
    if (VIDEO_EXTENSIONS.has(ext)) continue
    stale.push(path.join(folderPath, entry))
  }

  return stale
}

export async function deleteToTrash(filePath: string): Promise<void> {
  const trashDir = path.join(path.dirname(filePath), '.trash')
  await fs.mkdir(trashDir, { recursive: true })
  const dest = path.join(trashDir, `${Date.now()}-${path.basename(filePath)}`)
  await fs.rename(filePath, dest)
}
