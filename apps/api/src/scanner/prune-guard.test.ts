import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { confirmMissing, newWalkReport } from './prune-guard.js'
import { walkRoot } from './walker.js'

/**
 * Issue #138 — a NAS dropout mid-scan made unreadable folders look empty, and prune
 * deleted 682 episode records whose files were all still on disk.
 */

const tmpRoot = path.join(process.cwd(), 'tmp', 'prune-guard-test')
let root: string

beforeAll(async () => {
  await fs.mkdir(tmpRoot, { recursive: true })
})

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpRoot, path.sep))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function touch(file: string): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, 'x')
  return file
}

function errno(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code })
}

describe('walkRoot — unreadable directories', () => {
  it('records a directory it cannot list instead of treating it as empty', async () => {
    const ok = await touch(path.join(root, 'Show A (2020)', 'Season 01', 'Show A - S01E01.mkv'))
    const deadDir = path.join(root, 'Show B (2021)')
    await touch(path.join(deadDir, 'Season 01', 'Show B - S01E01.mkv'))

    const realReaddir = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation(((dir: string, opts: unknown) =>
      dir === deadDir ? Promise.reject(errno('EHOSTDOWN')) : realReaddir(dir, opts as never)) as typeof fs.readdir)

    const report = newWalkReport()
    const seen: string[] = []
    for await (const f of walkRoot(root, report)) seen.push(f.path)

    expect(seen).toEqual([ok])
    expect(report.unreadableDirs).toEqual([deadDir])
  })
})

describe('confirmMissing', () => {
  it('returns a candidate whose file is really gone', async () => {
    const gone = { path: path.join(root, 'Gone (2000)', 'Gone - S01E01.mkv') }
    expect(await confirmMissing([gone])).toEqual([gone])
  })

  it('keeps a candidate whose file still exists (the walk missed it)', async () => {
    const present = { path: await touch(path.join(root, 'Here (2000)', 'Here - S01E01.mkv')) }
    expect(await confirmMissing([present])).toEqual([])
  })

  it('keeps candidates under an unreadable directory without touching the disk', async () => {
    const deadDir = path.join(root, 'Fire Country (2022)')
    const shielded = { path: path.join(deadDir, 'Season 01', 'Fire Country - S01E01.mkv') }
    const stat = vi.spyOn(fs, 'stat')

    expect(await confirmMissing([shielded], [deadDir])).toEqual([])
    expect(stat).not.toHaveBeenCalled()
  })

  it('does not treat a sibling folder sharing a name prefix as shielded', async () => {
    const gone = { path: path.join(root, 'Dexter New Blood (2021)', 'Dexter New Blood - S01E01.mkv') }
    expect(await confirmMissing([gone], [path.join(root, 'Dexter')])).toEqual([gone])
  })

  it('stops at the first indeterminate error and keeps it and everything after it', async () => {
    const first = { path: path.join(root, 'A', 'a.mkv') }
    const flaky = { path: path.join(root, 'B', 'b.mkv') }
    const after = { path: path.join(root, 'C', 'c.mkv') }
    const stat = vi.spyOn(fs, 'stat').mockImplementation((async (p: string) => {
      if (p === first.path) throw errno('ENOENT')
      throw errno('EIO')
    }) as typeof fs.stat)

    expect(await confirmMissing([first, flaky, after])).toEqual([first])
    expect(stat).toHaveBeenCalledTimes(2)
  })

  it('treats ENOTDIR (parent replaced by a file) as gone', async () => {
    const candidate = { path: path.join(root, 'x', 'y.mkv') }
    vi.spyOn(fs, 'stat').mockRejectedValue(errno('ENOTDIR'))
    expect(await confirmMissing([candidate])).toEqual([candidate])
  })
})
