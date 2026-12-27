/**
 * A show counts as matched when it carries either provider id: TVDB-only shows
 * (tmdbId null, tvdbId set) are fully matched, TVDB being authoritative for them.
 */
export const UNMATCHED_SHOW_WHERE = { tmdbId: null, tvdbId: null } as const

/** True when the show has a TMDB or TVDB id. */
export function isShowMatched(show: { tmdbId: number | null; tvdbId: number | null }): boolean {
  return show.tmdbId != null || show.tvdbId != null
}
