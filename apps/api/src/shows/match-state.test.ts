import { describe, it, expect } from 'vitest'
import { isShowMatched, UNMATCHED_SHOW_WHERE } from './match-state.js'

describe('isShowMatched', () => {
  it('is true with a TMDB id', () => expect(isShowMatched({ tmdbId: 1396, tvdbId: null })).toBe(true))
  it('is true for a TVDB-only show', () => expect(isShowMatched({ tmdbId: null, tvdbId: 75299 })).toBe(true))
  it('is false with neither id', () => expect(isShowMatched({ tmdbId: null, tvdbId: null })).toBe(false))
})

describe('UNMATCHED_SHOW_WHERE', () => {
  it('requires both ids to be null', () => expect(UNMATCHED_SHOW_WHERE).toEqual({ tmdbId: null, tvdbId: null }))
})
