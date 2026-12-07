import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { plannedSubtitleName, trailingSubtitleTags, pairSubtitles } from './subtitles.js'

const VIDEO = "National Lampoon's Christmas Vacation - Un Natale esplosivo (1989)"

describe('trailingSubtitleTags', () => {
  it('reads the language and flags at the end of a release name', () => {
    expect(trailingSubtitleTags('Un.Natale.esplosivo.1989.ITA-ENG.Bluray.1080p_ita')).toEqual(['ita'])
    expect(trailingSubtitleTags('Un.Natale.esplosivo.1989.ITA-ENG.Bluray.1080p_ita_forced')).toEqual(['ita', 'forced'])
    expect(trailingSubtitleTags('Film.2001.English.SDH')).toEqual(['eng', 'sdh'])
  })

  it('puts languages before flags', () => {
    expect(trailingSubtitleTags('Film.forced.eng')).toEqual(['eng', 'forced'])
  })

  it('returns no tags when the name does not end in one', () => {
    expect(trailingSubtitleTags('Film.2001.1080p.BluRay')).toEqual([])
  })
})

describe('plannedSubtitleName (issue #142)', () => {
  it('claims a subtitle from another release when adopting strays', () => {
    expect(plannedSubtitleName('Un.Natale.esplosivo.1989.ITA-ENG.Bluray.1080p_ita_forced.srt', VIDEO, true)).toBe(
      `${VIDEO}.ita.forced.srt`,
    )
  })

  it('leaves a subtitle from another release alone when not adopting', () => {
    expect(plannedSubtitleName('Other.Release_ita.srt', VIDEO, false)).toBeNull()
  })

  it('normalises an underscore before the language tag', () => {
    expect(plannedSubtitleName(`${VIDEO}_ita.srt`, VIDEO, false)).toBe(`${VIDEO}.ita.srt`)
  })

  it('leaves an already paired subtitle alone', () => {
    expect(plannedSubtitleName(`${VIDEO}.ita.srt`, VIDEO, true)).toBeNull()
    expect(plannedSubtitleName(`${VIDEO}.srt`, VIDEO, true)).toBeNull()
  })

  it('does not treat another part or episode as tags', () => {
    expect(plannedSubtitleName('Film - part10.srt', 'Film - part1', false)).toBeNull()
    expect(plannedSubtitleName('Film-cd1_ita.srt', 'Film', false)).toBeNull()
  })

  it('ignores non-subtitle files', () => {
    expect(plannedSubtitleName('poster.jpg', VIDEO, true)).toBeNull()
    expect(plannedSubtitleName('movie.nfo', VIDEO, true)).toBeNull()
  })
})

describe('pairSubtitles — real directory', () => {
  const dir = path.join(process.cwd(), 'tmp', 'subtitles-test')

  beforeEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
    await fs.mkdir(dir, { recursive: true })
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  async function touch(...names: string[]): Promise<void> {
    for (const n of names) await fs.writeFile(path.join(dir, n), n)
  }

  it('pairs stray subtitles with the only video in the folder', async () => {
    await touch(`${VIDEO}.mkv`, 'Un.Natale.1080p_ita.srt', 'Un.Natale.1080p_ita_forced.srt', 'poster.jpg')
    const result = await pairSubtitles(dir, VIDEO, { adoptStrays: true })
    expect(result.renamed).toHaveLength(2)
    expect((await fs.readdir(dir)).sort()).toEqual(
      [`${VIDEO}.ita.forced.srt`, `${VIDEO}.ita.srt`, `${VIDEO}.mkv`, 'poster.jpg'].sort(),
    )
  })

  it('refuses to adopt strays when the folder holds more than one video', async () => {
    await touch('Film - part1.mkv', 'Film - part2.mkv', 'Film.cd2_ita.srt')
    const result = await pairSubtitles(dir, 'Film - part1', { adoptStrays: true })
    expect(result.renamed).toEqual([])
    expect(await fs.readdir(dir)).toContain('Film.cd2_ita.srt')
  })

  it('never overwrites an existing subtitle', async () => {
    await touch(`${VIDEO}.mkv`, `${VIDEO}.ita.srt`, 'Other.Release_ita.srt')
    const result = await pairSubtitles(dir, VIDEO, { adoptStrays: true })
    expect(result.renamed).toEqual([])
    expect(result.skipped).toHaveLength(1)
    expect(await fs.readFile(path.join(dir, `${VIDEO}.ita.srt`), 'utf8')).toBe(`${VIDEO}.ita.srt`)
  })

  it('changes nothing on disk in a dry run', async () => {
    await touch(`${VIDEO}.mkv`, 'Other.Release_ita.srt')
    const result = await pairSubtitles(dir, VIDEO, { adoptStrays: true, dryRun: true })
    expect(result.renamed).toHaveLength(1)
    expect(await fs.readdir(dir)).toContain('Other.Release_ita.srt')
  })
})
