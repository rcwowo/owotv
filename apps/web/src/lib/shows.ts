import { channels, episodes, seasons, shows } from '@owotv/db'
import { asc, count, eq } from 'drizzle-orm'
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

export async function getShows(
  filter: { channelId?: number } = {},
): Promise<Show[]> {
  const d = db()
  const [showRows, seasonRows, episodeRows, channelRows] = await d.batch([
    d.select().from(shows).orderBy(asc(shows.sort), asc(shows.id)),
    d.select().from(seasons).orderBy(asc(seasons.sort), asc(seasons.id)),
    d.select().from(episodes).orderBy(asc(episodes.sort), asc(episodes.id)),
    d
      .select({
        id: channels.id,
        slug: channels.slug,
        displayName: channels.displayName,
        avatarUrl: channels.avatarUrl,
      })
      .from(channels),
  ])
  const channelsById = new Map(channelRows.map(({ id, ...c }) => [id, c]))

  return showRows
    .filter((show) => !filter.channelId || show.channelId === filter.channelId)
    .map((show) => ({
      id: show.slug,
      title: show.name,
      description: show.description,
      coverUrl: show.coverUrl ?? '',
      logoUrl: show.logoUrl ?? '',
      channel: channelsById.get(show.channelId)!,
      seasons: seasonRows
        .filter((s) => s.showId === show.id)
        .map((season) => ({
          id: season.slug,
          title: season.title,
          episodes: episodeRows
            .filter((e) => e.seasonId === season.id)
            .map((e) => ({
              id: e.slug,
              title: e.title,
              thumbnailUrl: e.thumbnailUrl ?? youtubeThumbnail(e.videoRef),
              videoUrl: `https://youtu.be/${e.videoRef}`,
              durationS: e.durationS,
              duration: formatDuration(e.durationS),
              airDate: e.airedAt,
            })),
        })),
    }))
}

export async function countShows(filter: { channelId?: number } = {}) {
  const [row] = await db()
    .select({ n: count() })
    .from(shows)
    .where(filter.channelId ? eq(shows.channelId, filter.channelId) : undefined)
  return row?.n ?? 0
}

export async function getShow(slug: string) {
  return (await getShows()).find((s) => s.id === slug)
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
