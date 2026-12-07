import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const findMany = vi.fn()
const update = vi.fn()
const logActivity = vi.fn()

vi.mock('@mediadillo/db', () => ({
  RenameTrigger: { manual: 'manual' },
  prisma: {
    renameLog: { deleteMany: vi.fn() },
    movieFile: { findMany: (...a: unknown[]) => findMany(...a), update: (...a: unknown[]) => update(...a) },
  },
}))
vi.mock('../activity/log.js', () => ({ logActivity: (...a: unknown[]) => logActivity(...a) }))

import { applyMovieRenames } from './rename.js'

const root = path.join(process.cwd(), 'tmp', 'rename-subtitles-test')
const TITLE = "National Lampoon's Christmas Vacation - Un Natale esplosivo"
const CANONICAL = `${TITLE} (1989)`

function movieFile(filePath: string, siblings = 1) {
  const file = { id: 'f1', path: filePath, edition: null, threeD: null }
  const files = Array.from({ length: siblings }, (_, i) => (i === 0 ? file : { ...file, id: `f${i + 1}` }))
  return { ...file, movie: { id: 'm1', title: TITLE, year: 1989, scanRoot: { path: root }, files } }
}

async function touch(dir: string, ...names: string[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  for (const n of names) await fs.writeFile(path.join(dir, n), n)
}

describe('applyMovieRenames — subtitles follow the video (issue #142)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await fs.rm(root, { recursive: true, force: true })
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('pairs subtitles from another release when the folder changes', async () => {
    const release = 'Un Natale esplosivo (1989) ITA-ENG BDRip 1080p [ArMor]'
    const oldDir = path.join(root, release)
    await touch(oldDir, `${release}.mkv`, 'Un.Natale.esplosivo.1989.Bluray.1080p_ita.srt', 'Un.Natale.esplosivo.1989.Bluray.1080p_ita_forced.srt')
    findMany.mockResolvedValue([movieFile(path.join(oldDir, `${release}.mkv`))])

    const result = await applyMovieRenames(['f1'])

    expect(result).toEqual({ renamed: 1, errors: [] })
    const newDir = path.join(root, CANONICAL)
    expect((await fs.readdir(newDir)).sort()).toEqual(
      [`${CANONICAL}.ita.forced.srt`, `${CANONICAL}.ita.srt`, `${CANONICAL}.mkv`].sort(),
    )
    await expect(fs.access(oldDir)).rejects.toThrow()
    expect(logActivity.mock.calls[0]![0].detail.subtitles).toHaveLength(2)
  })

  it('carries named subtitles on a filename-only rename', async () => {
    const dir = path.join(root, CANONICAL)
    await touch(dir, 'old name.mkv', 'old name_eng.srt', 'old name-thumb.jpg')
    findMany.mockResolvedValue([movieFile(path.join(dir, 'old name.mkv'))])

    await applyMovieRenames(['f1'])

    expect((await fs.readdir(dir)).sort()).toEqual(
      [`${CANONICAL}-thumb.jpg`, `${CANONICAL}.eng.srt`, `${CANONICAL}.mkv`].sort(),
    )
  })

  it('does not hand a multi-part movie\'s stray subtitles to one part', async () => {
    const dir = path.join(root, 'release')
    await touch(dir, 'release cd1.mkv', 'release cd2.mkv', 'Some.Other.Release_ita.srt')
    findMany.mockResolvedValue([movieFile(path.join(dir, 'release cd1.mkv'), 2)])

    await applyMovieRenames(['f1'])

    // The folder's sidecars move with the first part (#71) but keep their names.
    expect(await fs.readdir(path.join(root, CANONICAL))).toContain('Some.Other.Release_ita.srt')
  })
})
