import fs from 'node:fs/promises'
import path from 'node:path'

// Move a file, falling back to copy+delete when source and destination are on different filesystems.
export async function moveFile(src: string, dst: string): Promise<void> {
  try {
    await fs.rename(src, dst)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await fs.copyFile(src, dst)
    await fs.unlink(src)
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export interface MoveFolderResult {
  /** Which mechanism actually moved the folder. */
  strategy: 'rename' | 'entry-by-entry'
  /** Entries relocated individually; 0 when the single rename succeeded. */
  entriesMoved: number
}

/**
 * Move a folder, falling back to moving its entries one by one when a single
 * rename of the directory is refused.
 *
 * SMB servers reject a cross-directory rename of a *directory* even when every
 * directory involved is writable, the uid owns them, and both sides are the
 * same mount. The refusal surfaces as EACCES, which points misleadingly at
 * permissions (issue #132). Renaming the individual entries between those same
 * two directories is permitted, so that is the fallback.
 *
 * Safety properties:
 * - An existing destination is refused rather than merged into.
 * - If an entry fails part-way, the entries already moved are put back, so a
 *   half-moved folder is never left behind. Rollback is best-effort: it cannot
 *   undo a copy+delete that already deleted its source, so the original error
 *   is always rethrown for the caller to surface.
 * - The source folder is only removed once it is genuinely empty.
 *
 * @throws if the destination exists, the source is missing, or the move fails.
 */
export async function moveFolder(src: string, dst: string): Promise<MoveFolderResult> {
  if (await exists(dst)) {
    throw new Error(`Destination already exists: ${dst}`)
  }

  try {
    await fs.rename(src, dst)
    return { strategy: 'rename', entriesMoved: 0 }
  } catch (err) {
    // A missing source is fatal -- there is nothing to fall back to.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw err
  }

  await fs.mkdir(dst, { recursive: true })

  const entries = await fs.readdir(src, { withFileTypes: true })
  const moved: Array<{ from: string; to: string; dir: boolean }> = []
  try {
    for (const entry of entries) {
      const from = path.join(src, entry.name)
      const to = path.join(dst, entry.name)
      if (entry.isDirectory()) {
        await moveFolder(from, to)
      } else {
        await moveFile(from, to)
      }
      moved.push({ from, to, dir: entry.isDirectory() })
    }
  } catch (err) {
    for (const entry of [...moved].reverse()) {
      try {
        if (entry.dir) await moveFolder(entry.to, entry.from)
        else await moveFile(entry.to, entry.from)
      } catch {
        // Best effort: report the original failure, not the rollback's.
      }
    }
    await fs.rmdir(dst).catch(() => {})
    throw err
  }

  const leftover = await fs.readdir(src)
  if (leftover.length === 0) {
    await fs.rmdir(src)
  }

  return { strategy: 'entry-by-entry', entriesMoved: moved.length }
}
