const INVALID_CHARS = /[/\\:*?"<>|@!]/g
const MULTI_SPACE = /\s{2,}/g
const LEADING_DOTS = /^\.+\s*/

// Map typographic/Unicode chars to plain ASCII equivalents before stripping.
// This avoids backup-tool failures on ellipsis, smart quotes, dashes, etc.
const TYPOGRAPHIC_MAP: [RegExp, string][] = [
  [/…/g, '...'],      // … ellipsis
  [/[–—]/g, '-'], // – en dash, — em dash
  [/[‘’ʼ]/g, "'"], // ' ' ʼ curly/modifier apostrophes
  [/[“”]/g, '"'], // " " curly double quotes
  [/½/g, ''],          // ½ fraction (8½ → 8)
  [/ª/g, 'a'],         // ª feminine ordinal
  [/º/g, 'o'],         // º masculine ordinal
  [/[•·∙‧]/g, '-'],    // • bullet & middot family — TMDB titles use it (WALL•E)
  [/°/g, ''],          // ° degree sign (Il 13° guerriero → Il 13 guerriero)
]

// Final guard: the enumerated map above can only cover characters we have already
// met. Any other non-ASCII symbol (\p{S}) or punctuation (\p{P}) is dropped so the
// documented ASCII-safety invariant holds for titles we have not seen yet.
//
// Letters (\p{L}) and digits are deliberately left alone: stripping them would
// reduce a CJK or Cyrillic title to an empty filename, which is far worse than a
// non-ASCII letter. The bug class this guards against is symbols and punctuation.
// The lookahead fences the class to characters outside printable ASCII, so ASCII
// punctuation that is legitimate in a filename (- ' ( ) . , & !) is never touched.
const NON_ASCII_SYMBOL_OR_PUNCT = /(?=[^\x20-\x7E])[\p{S}\p{P}]/gu

const FRACTION_SLASH = '\u2044'

/**
 * Non-ASCII number characters (\p{No}) are neither letters nor symbols, so the guard
 * above let them through: "9-1-1 Lone Star - S05E03 - Cl₂" reached disk (issue #140), and
 * `₂` is not in Windows-1252, so legacy tools and FAT media show it as `?`.
 * Compatibility decomposition gives the ASCII form: `₂`/`²`/`①` become a plain digit.
 * Vulgar fractions are dropped, extending the existing `½` rule (8½ → 8) so that
 * titles already organized under it keep their names: 33⅓ → 33.
 */
function asciiNumber(ch: string): string {
  const decomposed = ch.normalize('NFKD')
  if (decomposed.includes(FRACTION_SLASH)) return ''
  return /^[\x20-\x7E]+$/.test(decomposed) ? decomposed : ch
}

export function sanitizeForFilename(str: string): string {
  // NFD decomposes accented letters into base + combining mark (e.g. è → e + ̀),
  // then we strip all combining marks, giving plain ASCII letters for free.
  let s = str.normalize('NFD').replace(/\p{Mn}/gu, '').replace(/\p{No}/gu, asciiNumber)
  for (const [pattern, replacement] of TYPOGRAPHIC_MAP) {
    s = s.replace(pattern, replacement)
  }
  return s
    .replace(INVALID_CHARS, '')
    .replace(NON_ASCII_SYMBOL_OR_PUNCT, '')
    .replace(MULTI_SPACE, ' ')
    .replace(LEADING_DOTS, '')
    .trim()
}

export function canonicalMovieFolderName(title: string, year: number | null): string {
  const t = sanitizeForFilename(title)
  return year ? `${t} (${year})` : t
}

const THREE_D_LABELS: Record<string, string> = {
  sbs: '3D SBS',
  ou: '3D OU',
  full_sbs: '3D Full-SBS',
  unknown: '3D',
}

export function canonicalMovieFileName(
  title: string,
  year: number | null,
  ext: string,
  partNumber: number | null = null,
  edition: string | null = null,
  threeD: string | null = null,
): string {
  const base = canonicalMovieFolderName(title, year)
  const part = partNumber !== null ? ` - part${partNumber}` : ''
  const td = threeD ? ` - ${THREE_D_LABELS[threeD] ?? '3D'}` : ''
  const ed = edition ? ` {edition-${edition}}` : ''
  return `${base}${part}${td}${ed}${ext}`
}

export function canonicalSeasonFolderName(seasonNumber: number): string {
  return `Season ${String(seasonNumber).padStart(2, '0')}`
}

export function canonicalEpisodeFileName(
  showTitle: string,
  seasonNumber: number,
  episodeStart: number,
  episodeTitle: string | null,
  ext: string,
  episodeEnd: number | null = null,
  partNumber: number | null = null,
): string {
  const s = String(seasonNumber).padStart(2, '0')
  const eStart = String(episodeStart).padStart(2, '0')
  let code = `S${s}E${eStart}`
  if (episodeEnd !== null && episodeEnd > episodeStart) {
    code += `E${String(episodeEnd).padStart(2, '0')}`
  }
  const show = sanitizeForFilename(showTitle)
  const partSuffix = partNumber !== null ? ` - part${partNumber}` : ''
  if (episodeTitle) {
    const title = sanitizeForFilename(episodeTitle)
    return `${show} - ${code} - ${title}${partSuffix}${ext}`
  }
  return `${show} - ${code}${partSuffix}${ext}`
}

/**
 * Whether a show's folder already carries its canonical `Title (Year)` name.
 *
 * This is the single definition of "organized" for a show. It used to be
 * derived independently in two places — the shows list computed it from the
 * folder name while `GET /shows/:id` hardcoded `false` — so the list and the
 * show page could disagree about the same show (issue #109).
 *
 * A show with no provider id is never organized: without a match there is no
 * canonical name to compare against.
 *
 * @param showFolder Absolute path of the show's folder, or null when unknown.
 * @param hasProviderId Whether the show carries a tmdbId or a tvdbId.
 */
export function isShowFolderCanonical(
  showFolder: string | null | undefined,
  title: string,
  year: number | null,
  hasProviderId: boolean,
): boolean {
  if (!hasProviderId || !showFolder) return false
  const folderName = showFolder.replace(/\/+$/, '').split('/').pop()
  return folderName === canonicalMovieFolderName(title, year)
}
