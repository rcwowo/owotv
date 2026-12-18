/**
 * URL state for the browsable lists (VODs, games, shows): which filters and
 * sort are picked, how far the list has been scrolled, and the menus that
 * change them.
 */
import type { FacetCount, GameOrder, VodFilter, VodOrder } from './data'
import { SHOW_SORTS, type ShowOrder } from './shows'

export interface FilterOption {
  value: string
  label: string
  count?: number
}

export interface FilterBarFilter {
  id: string
  /** Trigger text while nothing is picked. */
  label: string
  /** The "no filter" row. */
  anyLabel: string
  value?: string
  options: FilterOption[]
  hrefFor: (value: string | undefined) => string
}

export const VODS_PAGE_SIZE = 24
export const GAMES_PAGE_SIZE = 60

/**
 * Lists remember how far they were scrolled as `?page=N`, and render pages
 * 1 to N when that URL is loaded. This caps N so one request stays cheap.
 */
export const MAX_PAGES = 25

export const MAX_FEED_PAGE = 10_000

export const VOD_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  longest: 'Longest first',
  shortest: 'Shortest first',
} as const satisfies Record<VodOrder, string>

export const GAME_SORTS = {
  streams: 'Most streamed',
  recent: 'Recently streamed',
  hours: 'Most hours',
  name: 'Name (A–Z)',
} as const satisfies Record<GameOrder, string>

export { SHOW_SORTS }

// ---- Reading the URL --------------------------------------------------------

export function readPage(params: URLSearchParams, max = MAX_PAGES) {
  const page = Number(params.get('page'))
  return Number.isSafeInteger(page) && page > 1 ? Math.min(page, max) : 1
}

const readSlug = (params: URLSearchParams, key: string) =>
  params.get(key)?.trim().toLowerCase() || undefined

function readYear(params: URLSearchParams) {
  const year = Number(params.get('year'))
  return Number.isInteger(year) && year >= 2000 && year <= 2099
    ? year
    : undefined
}

function readChoice<T extends string>(
  params: URLSearchParams,
  key: string,
  choices: Record<T, string>,
  fallback: T,
): T {
  const value = params.get(key)
  return value && Object.hasOwn(choices, value) ? (value as T) : fallback
}

/** A query string from the set values, or "" when none are. */
export function toSearch(values: Record<string, string | number | undefined>) {
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== '') out.set(key, String(value))
  const s = out.toString()
  return s ? `?${s}` : ''
}

export const yearRange = (year: number | undefined): VodFilter =>
  year
    ? {
        from: new Date(Date.UTC(year, 0, 1)),
        to: new Date(Date.UTC(year + 1, 0, 1)),
      }
    : {}

/** Leaves out the first page and the default sort, so plain URLs stay plain. */
const pageValue = (page?: number) => (page && page > 1 ? page : undefined)

// ---- Menus ------------------------------------------------------------------

/** Keeps a picked value listed even when it no longer has results. */
const ensure = (options: FacetCount[], value: string | undefined) =>
  value && !options.some((o) => o.value === value)
    ? [{ value, label: value, count: 0 }, ...options]
    : options

function facet(
  id: string,
  label: string,
  value: string | undefined,
  options: FacetCount[],
  hrefFor: (value: string | undefined) => string,
): FilterBarFilter {
  return {
    id,
    label,
    anyLabel: `Any ${label.toLowerCase()}`,
    value,
    options: ensure(options, value),
    hrefFor,
  }
}

function sortMenu<T extends string>(
  sorts: Record<T, string>,
  value: T,
  fallback: T,
  hrefFor: (value: T) => string,
): FilterBarFilter {
  return {
    id: 'sort',
    label: 'Sort',
    anyLabel: sorts[fallback],
    value: value === fallback ? undefined : value,
    options: (Object.keys(sorts) as T[])
      .filter((key) => key !== fallback)
      .map((key) => ({ value: key, label: sorts[key] })),
    hrefFor: (v) => hrefFor((v as T | undefined) ?? fallback),
  }
}

// ---- VOD lists --------------------------------------------------------------

export interface VodListState {
  channel?: string
  game?: string
  year?: number
  sort: VodOrder
}

export function readVodListState(params: URLSearchParams): VodListState {
  return {
    channel: readSlug(params, 'channel'),
    game: readSlug(params, 'game'),
    year: readYear(params),
    sort: readChoice(params, 'sort', VOD_SORTS, 'newest'),
  }
}

export const vodListSearch = (state: VodListState, page?: number) =>
  toSearch({
    channel: state.channel,
    game: state.game,
    year: state.year,
    sort: state.sort === 'newest' ? undefined : state.sort,
    page: pageValue(page),
  })

export const vodListFilter = (state: VodListState): VodFilter => ({
  channelSlug: state.channel,
  gameSlug: state.game,
  ...yearRange(state.year),
})

export const isVodListFiltered = (state: VodListState) =>
  !!(state.channel || state.game || state.year)

/**
 * The menus for a VOD list. A facet is offered only when its counts are
 * given, so pages leave out what their path already fixes.
 */
export function vodListMenus(
  state: VodListState,
  href: (state: VodListState) => string,
  facets: {
    channels?: FacetCount[]
    games?: FacetCount[]
    years?: FacetCount[]
  },
): FilterBarFilter[] {
  const year = state.year ? String(state.year) : undefined
  return [
    facets.channels &&
      facet('channel', 'Channel', state.channel, facets.channels, (v) =>
        href({ ...state, channel: v }),
      ),
    facets.games &&
      facet('game', 'Game', state.game, facets.games, (v) =>
        href({ ...state, game: v }),
      ),
    facets.years &&
      facet('year', 'Year', year, facets.years, (v) =>
        href({ ...state, year: v ? Number(v) : undefined }),
      ),
    sortMenu(VOD_SORTS, state.sort, 'newest', (sort) =>
      href({ ...state, sort }),
    ),
  ].filter((f) => !!f)
}

// ---- Game lists -------------------------------------------------------------

export interface GameListState {
  channel?: string
  year?: number
  sort: GameOrder
}

export function readGameListState(params: URLSearchParams): GameListState {
  return {
    channel: readSlug(params, 'channel'),
    year: readYear(params),
    sort: readChoice(params, 'sort', GAME_SORTS, 'streams'),
  }
}

export const gameListSearch = (state: GameListState, page?: number) =>
  toSearch({
    channel: state.channel,
    year: state.year,
    sort: state.sort === 'streams' ? undefined : state.sort,
    page: pageValue(page),
  })

export const gameListFilter = (state: GameListState): VodFilter => ({
  channelSlug: state.channel,
  ...yearRange(state.year),
})

export function gameListMenus(
  state: GameListState,
  href: (state: GameListState) => string,
  facets: { channels?: FacetCount[]; years: FacetCount[] },
): FilterBarFilter[] {
  const year = state.year ? String(state.year) : undefined
  return [
    facets.channels &&
      facet('channel', 'Channel', state.channel, facets.channels, (v) =>
        href({ ...state, channel: v }),
      ),
    facet('year', 'Year', year, facets.years, (v) =>
      href({ ...state, year: v ? Number(v) : undefined }),
    ),
    sortMenu(GAME_SORTS, state.sort, 'streams', (sort) =>
      href({ ...state, sort }),
    ),
  ].filter((f) => !!f)
}

// ---- Show lists -------------------------------------------------------------

export interface ShowListState {
  channel?: string
  sort: ShowOrder
}

export function readShowListState(params: URLSearchParams): ShowListState {
  return {
    channel: readSlug(params, 'channel'),
    sort: readChoice(params, 'sort', SHOW_SORTS, 'featured'),
  }
}

export const showListSearch = (state: ShowListState) =>
  toSearch({
    channel: state.channel,
    sort: state.sort === 'featured' ? undefined : state.sort,
  })

export function showListMenus(
  state: ShowListState,
  href: (state: ShowListState) => string,
  facets: { channels?: FacetCount[] } = {},
): FilterBarFilter[] {
  return [
    facets.channels &&
      facet('channel', 'Channel', state.channel, facets.channels, (v) =>
        href({ ...state, channel: v }),
      ),
    sortMenu(SHOW_SORTS, state.sort, 'featured', (sort) =>
      href({ ...state, sort }),
    ),
  ].filter((f) => !!f)
}
