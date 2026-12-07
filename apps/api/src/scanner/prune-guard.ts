import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Filled in by the walker: directories it could not list. Their contents are unknown,
 * not empty, so nothing under them may be pruned.
 */
export interface WalkReport {
  unreadableDirs: string[]
}

export function newWalkReport(): WalkReport {
  return { unreadableDirs: [] }
}

/** Errors that prove a path is gone, as opposed to "the NAS didn't answer". */
const GONE_CODES = new Set(['ENOENT', 'ENOTDIR'])

function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined
}

function isUnder(filePath: string, dirs: readonly string[]): boolean {
  return dirs.some((dir) => filePath.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep))
}

/**
 * Narrow prune candidates (DB rows whose file the walk did not see) to the ones that are
 * provably gone from disk.
 *
 * Not seeing a file is not proof that it is gone. On 2026-12-06 the Milan NAS stopped
 * answering mid-scan. Directory reads failed, the walker treated those folders as empty,
 * and 682 episode files were pruned while every one of them was still on disk.
 *
 * Each candidate:
 * - under a directory the walk could not read → kept, without asking the disk;
 * - `stat` succeeds → kept (the walk missed it, e.g. the server returned an empty listing);
 * - `stat` fails with ENOENT/ENOTDIR → returned for pruning;
 * - `stat` fails any other way (EIO, EHOSTDOWN, ETIMEDOUT…) → the NAS is unreliable right
 *   now, so this candidate and every remaining one is kept. This also avoids waiting out a
 *   soft-mount timeout once per file.
 */
export async function confirmMissing<T extends { path: string }>(
  candidates: readonly T[],
  unreadableDirs: readonly string[] = [],
): Promise<T[]> {
  const gone: T[] = []
  let shielded = 0
  let present = 0

  for (const [index, candidate] of candidates.entries()) {
    if (isUnder(candidate.path, unreadableDirs)) {
      shielded++
      continue
    }
    try {
      await fs.stat(candidate.path)
      present++
    } catch (err) {
      const code = errorCode(err)
      if (code && GONE_CODES.has(code)) {
        gone.push(candidate)
        continue
      }
      console.warn(
        `[prune] cannot confirm ${candidate.path} is gone (${code ?? String(err)}); ` +
        `keeping it and the ${candidates.length - index - 1} remaining candidate(s)`,
      )
      break
    }
  }

  if (shielded > 0) console.warn(`[prune] kept ${shielded} file(s) under unreadable directories`)
  if (present > 0) console.warn(`[prune] kept ${present} file(s) the walk missed but that still exist on disk`)
  return gone
}
