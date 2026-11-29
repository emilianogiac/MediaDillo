import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { moveFolder } from './move.js'

const tmpRoot = path.join(process.cwd(), 'tmp', 'move-test')

beforeAll(async () => {
  await fs.mkdir(tmpRoot, { recursive: true })
})

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpRoot, path.sep))
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function seed(folder: string, files: Record<string, string>): Promise<void> {
  await fs.mkdir(folder, { recursive: true })
  for (const [name, body] of Object.entries(files)) {
    const full = path.join(folder, name)
    await fs.mkdir(path.dirname(full), { recursive: true })
    await fs.writeFile(full, body)
  }
}

async function listing(folder: string): Promise<string[]> {
  return (await fs.readdir(folder)).sort()
}

describe('moveFolder', () => {
  it('moves a folder with a plain rename when the filesystem allows it', async () => {
    const src = path.join(dir, 'src', 'Uno Rosso (2024)')
    const dst = path.join(dir, 'dst', 'Uno Rosso (2024)')
    await seed(src, { 'Uno Rosso (2024).mkv': 'video', 'poster.jpg': 'img' })
    await fs.mkdir(path.join(dir, 'dst'), { recursive: true })

    const result = await moveFolder(src, dst)

    expect(result.strategy).toBe('rename')
    expect(await listing(dst)).toEqual(['Uno Rosso (2024).mkv', 'poster.jpg'])
    await expect(fs.access(src)).rejects.toThrow()
  })

  it('refuses an existing destination instead of merging into it', async () => {
    const src = path.join(dir, 'src', 'Movie (2024)')
    const dst = path.join(dir, 'dst', 'Movie (2024)')
    await seed(src, { 'new.mkv': 'new' })
    await seed(dst, { 'existing.mkv': 'keep' })

    await expect(moveFolder(src, dst)).rejects.toThrow(/Destination already exists/)
    // Both sides untouched.
    expect(await listing(src)).toEqual(['new.mkv'])
    expect(await listing(dst)).toEqual(['existing.mkv'])
  })

  it('propagates a missing source rather than creating an empty destination', async () => {
    const src = path.join(dir, 'nope')
    const dst = path.join(dir, 'dst')

    await expect(moveFolder(src, dst)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(fs.access(dst)).rejects.toThrow()
  })

  it('falls back to moving entries individually when the directory rename is refused', async () => {
    const src = path.join(dir, 'src', 'Show (2021)')
    const dst = path.join(dir, 'dst', 'Show (2021)')
    await seed(src, {
      'a.mkv': 'a',
      'b.mkv': 'b',
      '.nfo-hidden': 'meta',
      'Season 01/c.mkv': 'c',
    })
    await fs.mkdir(path.join(dir, 'dst'), { recursive: true })

    // Reject only the directory rename, exactly as the SMB server does, while
    // leaving the per-entry renames working.
    const realRename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(from) === src && String(to) === dst) {
        const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      }
      return realRename(from as string, to as string)
    })

    const result = await moveFolder(src, dst)

    expect(result.strategy).toBe('entry-by-entry')
    expect(result.entriesMoved).toBe(4)
    expect(await listing(dst)).toEqual(['.nfo-hidden', 'Season 01', 'a.mkv', 'b.mkv'])
    expect(await listing(path.join(dst, 'Season 01'))).toEqual(['c.mkv'])
    // Source is gone once empty.
    await expect(fs.access(src)).rejects.toThrow()
  })

  it('rolls back and leaves no half-moved folder when one entry fails', async () => {
    const src = path.join(dir, 'src', 'Show (2021)')
    const dst = path.join(dir, 'dst', 'Show (2021)')
    await seed(src, { 'a.mkv': 'a', 'b.mkv': 'b', 'c.mkv': 'c' })
    await fs.mkdir(path.join(dir, 'dst'), { recursive: true })

    const realRename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      const f = String(from)
      if (f === src) {
        const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      }
      if (f.endsWith('b.mkv')) {
        const err = new Error('EIO: i/o error') as NodeJS.ErrnoException
        err.code = 'EIO'
        throw err
      }
      return realRename(f, to as string)
    })

    await expect(moveFolder(src, dst)).rejects.toThrow(/EIO/)

    // Everything is back where it started, and no empty destination is left.
    expect(await listing(src)).toEqual(['a.mkv', 'b.mkv', 'c.mkv'])
    await expect(fs.access(dst)).rejects.toThrow()
  })

  it('leaves the source in place when something it does not own remains behind', async () => {
    const src = path.join(dir, 'src', 'Show (2021)')
    const dst = path.join(dir, 'dst', 'Show (2021)')
    await seed(src, { 'a.mkv': 'a' })
    await fs.mkdir(path.join(dir, 'dst'), { recursive: true })

    const realRename = fs.rename.bind(fs)
    let appeared = false
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      const f = String(from)
      if (f === src) {
        const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      }
      const out = await realRename(f, to as string)
      // Simulate another writer dropping a file in mid-move.
      if (!appeared) {
        appeared = true
        await fs.writeFile(path.join(src, 'late.part'), 'partial')
      }
      return out
    })

    const result = await moveFolder(src, dst)

    expect(result.strategy).toBe('entry-by-entry')
    expect(await listing(dst)).toEqual(['a.mkv'])
    // Source kept, not deleted, because it is not empty.
    expect(await listing(src)).toEqual(['late.part'])
  })
})
