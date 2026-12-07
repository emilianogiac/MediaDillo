import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Subtitle pairing (issue #142).
 *
 * Plex, Jellyfin and Kodi offer a subtitle for a video only when its name is
 * `<video basename>[.<lang>][.<flag>…].<ext>`. Downloads often arrive with subtitles
 * named after a different release (`Film.1989.Bluray.1080p_ita.srt`) or with `_` / `-`
 * before the language tag, and neither is picked up. These helpers compute the
 * player-facing name and apply it without ever overwriting an existing file.
 */

export const SUBTITLE_EXTENSIONS = new Set(['.srt', '.sub', '.idx', '.sup', '.ass', '.ssa', '.vtt', '.mks'])

const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4', '.avi', '.m4v', '.mov', '.wmv', '.ts', '.mpg', '.mpeg'])

// ISO 639-1 and 639-2 (B and T) codes for the languages that actually show up in the
// library. Deliberately not the full list: every extra code is another word that a
// release name could end with by accident.
const LANGUAGE_CODES = new Set([
  'it', 'ita', 'en', 'eng', 'es', 'spa', 'fr', 'fre', 'fra', 'de', 'ger', 'deu',
  'pt', 'por', 'nl', 'dut', 'nld', 'ru', 'rus', 'ja', 'jpn', 'zh', 'chi', 'zho',
  'ko', 'kor', 'ar', 'ara', 'sv', 'swe', 'nor', 'da', 'dan', 'fi', 'fin', 'pl', 'pol',
  'cs', 'cze', 'ces', 'hu', 'hun', 'el', 'gre', 'ell', 'tr', 'tur', 'he', 'heb',
  'ro', 'rum', 'ron', 'und',
])

const LANGUAGE_NAMES: Record<string, string> = {
  italian: 'ita', italiano: 'ita', english: 'eng', inglese: 'eng', spanish: 'spa',
  french: 'fre', german: 'ger', portuguese: 'por', dutch: 'dut', russian: 'rus',
  japanese: 'jpn', chinese: 'chi', korean: 'kor',
}

// Flags Jellyfin and Plex read after the language tag.
const SUBTITLE_FLAGS = new Set(['forced', 'sdh', 'cc', 'hi', 'default'])

export function isSubtitleFile(filename: string): boolean {
  return SUBTITLE_EXTENSIONS.has(path.extname(filename).toLowerCase())
}

function tagFor(token: string): { tag: string; isFlag: boolean } | null {
  const lower = token.toLowerCase()
  if (SUBTITLE_FLAGS.has(lower)) return { tag: lower, isFlag: true }
  if (LANGUAGE_CODES.has(lower)) return { tag: lower, isFlag: false }
  const named = LANGUAGE_NAMES[lower]
  return named ? { tag: named, isFlag: false } : null
}

/** Languages first, then flags — the order the players document — without duplicates. */
function orderTags(found: Array<{ tag: string; isFlag: boolean }>): string[] {
  const languages = found.filter((t) => !t.isFlag).map((t) => t.tag)
  const flags = found.filter((t) => t.isFlag).map((t) => t.tag)
  return [...new Set([...languages, ...flags])]
}

function tokens(text: string): string[] {
  return text.split(/[.\-_\s]+/).filter(Boolean)
}

/**
 * Tags when every token of `text` is a language or flag, otherwise null.
 * Used on the part of a name after the video basename, where an unknown token
 * (`-cd1`, ` Part 2`) means the file is not a plain subtitle of this video.
 */
export function strictSubtitleTags(text: string): string[] | null {
  const found = tokens(text).map(tagFor)
  if (found.some((t) => t === null)) return null
  return orderTags(found as Array<{ tag: string; isFlag: boolean }>)
}

/** The trailing run of language/flag tokens of a release-style name (`…1080p_ita_forced` → ita, forced). */
export function trailingSubtitleTags(stem: string): string[] {
  const found: Array<{ tag: string; isFlag: boolean }> = []
  const parts = tokens(stem)
  for (let i = parts.length - 1; i >= 0; i--) {
    const tag = tagFor(parts[i]!)
    if (!tag) break
    found.unshift(tag)
  }
  return orderTags(found)
}

export function subtitleName(videoBase: string, tags: string[], ext: string): string {
  return [videoBase, ...tags].join('.') + ext
}

/**
 * The name a subtitle should carry to pair with `videoBase`, or null to leave it alone.
 *
 * - Named after the video: only rewritten when the rest is all tags (`_ita` → `.ita`).
 * - Named after something else: claimed only when `adoptStrays` is set, which callers
 *   pass when the folder holds a single video, so the subtitle can belong to nothing else.
 */
export function plannedSubtitleName(entry: string, videoBase: string, adoptStrays: boolean): string | null {
  if (!videoBase || !isSubtitleFile(entry)) return null
  const ext = path.extname(entry)
  const stem = entry.slice(0, entry.length - ext.length)
  let target: string
  const rest = stem.startsWith(videoBase) ? stem.slice(videoBase.length) : null
  if (rest !== null && (rest === '' || /^[.\-_\s]/.test(rest))) {
    // A dotted name (`.forced.eng`) already pairs; only `_ita` / `-ita` need rewriting.
    if (!/[-_\s]/.test(rest)) return null
    const tags = strictSubtitleTags(rest)
    if (!tags) return null
    target = subtitleName(videoBase, tags, ext)
  } else {
    if (!adoptStrays) return null
    target = subtitleName(videoBase, trailingSubtitleTags(stem), ext)
  }
  return target === entry ? null : target
}

export interface SubtitleRename {
  from: string
  to: string
}

export interface PairResult {
  renamed: SubtitleRename[]
  /** Subtitles that would have collided with an existing file and were left as they are. */
  skipped: SubtitleRename[]
}

export interface PairOptions {
  /** Claim subtitles not named after the video. Only safe when the folder holds that one video. */
  adoptStrays?: boolean
  dryRun?: boolean
}

async function listFiles(folder: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(folder, { withFileTypes: true })
    return entries.filter((e) => e.isFile()).map((e) => e.name)
  } catch (err) {
    console.warn(`[subtitles] cannot read ${folder}:`, err)
    return []
  }
}

/**
 * Renames the subtitles in `folder` so they pair with the video `videoBase`.
 *
 * `adoptStrays` is ignored unless the folder really holds exactly one video and it is
 * `videoBase`, so a caller cannot hand one episode another episode's subtitles.
 * Names are compared case-insensitively because the library sits on an SMB share.
 */
export async function pairSubtitles(folder: string, videoBase: string, options: PairOptions = {}): Promise<PairResult> {
  const result: PairResult = { renamed: [], skipped: [] }
  const files = await listFiles(folder)
  const videos = files.filter((f) => VIDEO_EXTENSIONS.has(path.extname(f).toLowerCase()))
  const adopt = options.adoptStrays === true && videos.length === 1 && path.parse(videos[0]!).name === videoBase
  const taken = new Set(files.map((f) => f.toLowerCase()))

  for (const entry of files) {
    const target = plannedSubtitleName(entry, videoBase, adopt)
    if (!target) continue
    const move = { from: path.join(folder, entry), to: path.join(folder, target) }
    const caseOnly = target.toLowerCase() === entry.toLowerCase()
    if (!caseOnly && taken.has(target.toLowerCase())) {
      result.skipped.push(move)
      continue
    }
    if (!options.dryRun && !(await renameQuietly(move))) continue
    taken.delete(entry.toLowerCase())
    taken.add(target.toLowerCase())
    result.renamed.push(move)
  }
  return result
}

async function renameQuietly(move: SubtitleRename): Promise<boolean> {
  try {
    await fs.rename(move.from, move.to)
    return true
  } catch (err) {
    console.warn(`[subtitles] could not rename ${move.from}:`, err)
    return false
  }
}
