import { channels, episodes, seasons, shows } from '@owotv/db'
import { asc, count, eq, inArray, type SQL } from 'drizzle-orm'
import { db, formatDuration, youtubeThumbnail, type ChannelRef } from './data'

export interface Episode {
  id: string
  title: string
  thumbnailUrl: string
  videoUrl: string
  durationS: number
  duration: string
  airDate: Date
}

export interface Season {
  id: string
  title: string
  episodes: Episode[]
}

export interface Show {
  id: string
  title: string
  description: string
  coverUrl: string
  logoUrl: string
  channel: ChannelRef
  seasons: Season[]
}

async function loadShows(where: SQL | undefined): Promise<Show[]> {
  const d = db()
  const showIds = d.select({ id: shows.id }).from(shows).where(where)
  const seasonIds = d
    .select({ id: seasons.id })
    .from(seasons)
    .where(inArray(seasons.showId, showIds))
  const [showRows, seasonRows, episodeRows, channelRows] = await d.batch([
    d.select().from(shows).where(where).orderBy(asc(shows.sort), asc(shows.id)),
    d
      .select()
      .from(seasons)
      .where(inArray(seasons.showId, showIds))
      .orderBy(asc(seasons.sort), asc(seasons.id)),
    d
      .select()
      .from(episodes)
      .where(inArray(episodes.seasonId, seasonIds))
      .orderBy(asc(episodes.sort), asc(episodes.id)),
    d
      .select({
        id: channels.id,
        slug: channels.slug,
        displayName: channels.displayName,
        avatarUrl: channels.avatarUrl,
      })
      .from(channels)
      .where(
        inArray(
          channels.id,
          d.select({ id: shows.channelId }).from(shows).where(where),
        ),
      ),
  ])
  const channelsById = new Map(channelRows.map(({ id, ...c }) => [id, c]))

  const episodesBySeason = new Map<number, Episode[]>()
  for (const e of episodeRows) {
    const list = episodesBySeason.get(e.seasonId) ?? []
    list.push({
      id: e.slug,
      title: e.title,
      thumbnailUrl: e.thumbnailUrl ?? youtubeThumbnail(e.videoRef),
      videoUrl: `https://youtu.be/${e.videoRef}`,
      durationS: e.durationS,
      duration: formatDuration(e.durationS),
      airDate: e.airedAt,
    })
    episodesBySeason.set(e.seasonId, list)
  }

  const seasonsByShow = new Map<number, Season[]>()
  for (const season of seasonRows) {
    const list = seasonsByShow.get(season.showId) ?? []
    list.push({
      id: season.slug,
      title: season.title,
      episodes: episodesBySeason.get(season.id) ?? [],
    })
    seasonsByShow.set(season.showId, list)
  }

  return showRows.map((show) => ({
    id: show.slug,
    title: show.name,
    description: show.description,
    coverUrl: show.coverUrl ?? '',
    logoUrl: show.logoUrl ?? '',
    channel: channelsById.get(show.channelId)!,
    seasons: seasonsByShow.get(show.id) ?? [],
  }))
}

export function getShows(filter: { channelId?: number } = {}): Promise<Show[]> {
  return loadShows(
    filter.channelId ? eq(shows.channelId, filter.channelId) : undefined,
  )
}

export async function countShows(filter: { channelId?: number } = {}) {
  const [row] = await db()
    .select({ n: count() })
    .from(shows)
    .where(filter.channelId ? eq(shows.channelId, filter.channelId) : undefined)
  return row?.n ?? 0
}

export async function getShow(slug: string) {
  const [show] = await loadShows(eq(shows.slug, slug))
  return show
}

export const SHOW_SORTS = {
  featured: 'Featured',
  latest: 'Latest episode',
  name: 'Name (A–Z)',
  episodes: 'Most episodes',
} as const
export type ShowOrder = keyof typeof SHOW_SORTS

const episodesOf = (show: Show) => show.seasons.flatMap((s) => s.episodes)

/** When the show's newest episode aired, in ms. 0 when it has none. */
export const latestAired = (show: Show) =>
  Math.max(0, ...episodesOf(show).map((e) => e.airDate.getTime()))

export const episodeCount = (show: Show) => episodesOf(show).length

/** `shows` in the given order. "featured" keeps the curated order. */
export function sortShows(shows: Show[], order: ShowOrder = 'featured') {
  const sorted = [...shows]
  switch (order) {
    case 'latest':
      return sorted.sort((a, b) => latestAired(b) - latestAired(a))
    case 'name':
      return sorted.sort((a, b) => a.title.localeCompare(b.title))
    case 'episodes':
      return sorted.sort((a, b) => episodeCount(b) - episodeCount(a))
    default:
      return sorted
  }
}
