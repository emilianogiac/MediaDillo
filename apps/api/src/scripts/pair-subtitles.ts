/**
 * One-off sweep: pair the library's existing subtitles with their videos (issue #142).
 *
 * Renames made before #142 left subtitles named after another release
 * (`Film.1989.Bluray_ita.srt`) or with `_ita` instead of `.ita`, so players never
 * offered them. This applies the rename-time rules to what is already on disk:
 *
 * - A movie folder holding its film's only file: every subtitle in it is the film's.
 * - Everything else (multi-part films, season folders): only subtitles already named
 *   after a video, with `_` / `-` before the tags rewritten to `.`.
 *
 * Never overwrites. Subtitles it cannot attribute are listed as `unpaired`.
 *
 *   docker compose exec app node apps/api/dist/scripts/pair-subtitles.js --dry-run
 *   docker compose exec app node apps/api/dist/scripts/pair-subtitles.js
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '@mediadillo/db'
import { isSubtitleFile, pairSubtitles, type SubtitleRename } from '../files/subtitles.js'

export interface SweepTarget {
  /** The video's path; its folder is the one swept. */
  videoPath: string
  adoptStrays: boolean
}

export interface SweepResult {
  renamed: SubtitleRename[]
  skipped: SubtitleRename[]
  unpaired: string[]
}

/** Movie files and episode files to sweep. A film only adopts strays when it is alone in its own folder. */
export async function loadSweepTargets(): Promise<SweepTarget[]> {
  const movieFiles = await prisma.movieFile.findMany({
    select: { path: true, movie: { select: { scanRoot: { select: { path: true } }, _count: { select: { files: true } } } } },
  })
  const episodeFiles = await prisma.episodeFile.findMany({ select: { path: true } })
  return [
    ...movieFiles.map((f) => ({
      videoPath: f.path,
      adoptStrays: f.movie._count.files === 1 && path.dirname(f.path) !== f.movie.scanRoot?.path,
    })),
    ...episodeFiles.map((f) => ({ videoPath: f.path, adoptStrays: false })),
  ]
}

async function subtitlesIn(folder: string): Promise<string[]> {
  try {
    return (await fs.readdir(folder)).filter(isSubtitleFile)
  } catch {
    return []
  }
}

export async function sweepSubtitles(targets: SweepTarget[], dryRun: boolean): Promise<SweepResult> {
  const result: SweepResult = { renamed: [], skipped: [], unpaired: [] }
  const byFolder = new Map<string, SweepTarget[]>()
  for (const t of targets) {
    const folder = path.dirname(t.videoPath)
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), t])
  }
  for (const [folder, videos] of byFolder) {
    // One readdir per folder up front: most folders have no subtitles, and the NAS is slow.
    if ((await subtitlesIn(folder)).length === 0) continue
    const bases = videos.map((v) => path.basename(v.videoPath, path.extname(v.videoPath)))
    for (const [i, video] of videos.entries()) {
      const paired = await pairSubtitles(folder, bases[i]!, { adoptStrays: video.adoptStrays, dryRun })
      result.renamed.push(...paired.renamed)
      result.skipped.push(...paired.skipped)
    }
    const renamedFrom = new Set(result.renamed.map((r) => r.from))
    for (const sub of await subtitlesIn(folder)) {
      const full = path.join(folder, sub)
      if (renamedFrom.has(full)) continue
      if (!bases.some((b) => sub.startsWith(b))) result.unpaired.push(full)
    }
  }
  return result
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run')
  const result = await sweepSubtitles(await loadSweepTargets(), dryRun)
  const verb = dryRun ? 'would rename' : 'renamed'
  for (const r of result.renamed) console.log(`[pair-subtitles] ${verb}: ${r.from} -> ${path.basename(r.to)}`)
  for (const s of result.skipped) console.log(`[pair-subtitles] skipped (target exists): ${s.from} -> ${path.basename(s.to)}`)
  for (const u of result.unpaired) console.log(`[pair-subtitles] unpaired: ${u}`)
  console.log(`[pair-subtitles] ${verb} ${result.renamed.length}, skipped ${result.skipped.length}, unpaired ${result.unpaired.length}`)
  await prisma.$disconnect()
}

// Only run when invoked directly, so the module stays importable from tests.
if (process.argv[1]?.endsWith('pair-subtitles.ts') || process.argv[1]?.endsWith('pair-subtitles.js')) {
  main().catch((err: unknown) => {
    console.error('[pair-subtitles] failed:', err)
    process.exitCode = 1
  })
}
