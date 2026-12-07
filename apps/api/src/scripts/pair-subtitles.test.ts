import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@mediadillo/db', () => ({ prisma: {} }))

import { sweepSubtitles } from './pair-subtitles.js'

const root = path.join(process.cwd(), 'tmp', 'pair-subtitles-test')

async function touch(dir: string, ...names: string[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  for (const n of names) await fs.writeFile(path.join(dir, n), n)
}

describe('sweepSubtitles (issue #142)', () => {
  beforeEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('adopts a sole film\'s strays, normalises named episode subtitles, and lists the rest', async () => {
    const film = path.join(root, 'film', 'Film (1989)')
    const season = path.join(root, 'tv', 'Show', 'Season 01')
    await touch(film, 'Film (1989).mkv', 'Film.1989.Bluray_ita.srt')
    await touch(season, 'Show - S01E01.mkv', 'Show - S01E02.mkv', 'Show - S01E01_eng.srt', 'random_ita.srt')

    const result = await sweepSubtitles(
      [
        { videoPath: path.join(film, 'Film (1989).mkv'), adoptStrays: true },
        { videoPath: path.join(season, 'Show - S01E01.mkv'), adoptStrays: false },
        { videoPath: path.join(season, 'Show - S01E02.mkv'), adoptStrays: false },
      ],
      false,
    )

    expect(result.renamed.map((r) => path.basename(r.to)).sort()).toEqual(['Film (1989).ita.srt', 'Show - S01E01.eng.srt'])
    expect(result.unpaired).toEqual([path.join(season, 'random_ita.srt')])
    expect(await fs.readdir(season)).toContain('random_ita.srt')
  })

  it('touches nothing in a dry run', async () => {
    const film = path.join(root, 'Film (1989)')
    await touch(film, 'Film (1989).mkv', 'Other_ita.srt')
    const result = await sweepSubtitles([{ videoPath: path.join(film, 'Film (1989).mkv'), adoptStrays: true }], true)
    expect(result.renamed).toHaveLength(1)
    expect(result.unpaired).toEqual([])
    expect(await fs.readdir(film)).toContain('Other_ita.srt')
  })
})
