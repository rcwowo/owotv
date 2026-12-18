import { listChannelSummaries } from '@/lib/channels'
import { listGames, listMonths, listVods, type VodSummary } from '@/lib/data'
import { getShows } from '@/lib/shows'
import type { SearchDoc } from './engine'

export interface SearchCorpus {
  docs: SearchDoc[]
  /** Full VOD rows, so the results page can render the usual cards. */
  vods: Map<string, VodSummary>
  multiChannel: boolean
}

/** Everything searchable on the site, read fresh from the database. */
export async function loadSearchCorpus(): Promise<SearchCorpus> {
  const [vods, games, months, shows, channels] = await Promise.all([
    listVods(),
    listGames(),
    listMonths(),
    getShows(),
    listChannelSummaries(),
  ])
  const docs: SearchDoc[] = []

  for (const channel of channels) {
    if (channel.vodCount === 0 && channel.showCount === 0) continue
    docs.push({
      kind: 'channel',
      id: channel.slug,
      title: channel.displayName,
      href: `/channels/${channel.slug}`,
      image: channel.avatarUrl ?? undefined,
      count: channel.vodCount,
      at: channel.latestAt?.getTime(),
      aliases: [channel.slug],
    })
  }

  for (const game of games) {
    docs.push({
      kind: 'game',
      id: game.slug,
      title: game.name,
      href: `/games/${game.slug}`,
      image: game.coverUrl ?? undefined,
      count: game.vodCount,
      at: game.latestAt.getTime(),
    })
  }

  for (const month of months) {
    docs.push({
      kind: 'month',
      id: month.slug,
      title: month.label,
      href: `/collection/${month.slug}`,
      count: month.vodCount,
      at: Date.UTC(month.year, month.month - 1, 1),
    })
  }

  for (const show of shows) {
    const episodeCount = show.seasons.reduce(
      (n, season) => n + season.episodes.length,
      0,
    )
    docs.push({
      kind: 'show',
      id: show.id,
      title: show.title,
      href: `/shows/${show.id}`,
      image: show.coverUrl || undefined,
      channel: show.channel.displayName,
      channelSlug: show.channel.slug,
      channelAvatar: show.channel.avatarUrl ?? undefined,
      count: episodeCount,
    })
    for (const season of show.seasons) {
      for (const episode of season.episodes) {
        docs.push({
          kind: 'episode',
          id: episode.id,
          title: episode.title,
          href: `/shows/${show.id}/${season.id}/${episode.id}`,
          image: episode.thumbnailUrl,
          at: episode.airDate.getTime(),
          context: `${show.title} · ${season.title}`,
          channel: show.channel.displayName,
          channelSlug: show.channel.slug,
          channelAvatar: show.channel.avatarUrl ?? undefined,
          duration: episode.duration,
        })
      }
    }
  }

  for (const vod of vods) {
    docs.push({
      kind: 'vod',
      id: vod.slug,
      title: vod.title,
      href: `/watch/${vod.slug}`,
      image: vod.thumbnailUrl,
      at: vod.streamedAt.getTime(),
      game: vod.game?.name,
      gameSlug: vod.game?.slug,
      channel: vod.channel.displayName,
      channelSlug: vod.channel.slug,
      channelAvatar: vod.channel.avatarUrl ?? undefined,
      duration: vod.duration,
    })
  }

  return {
    docs,
    vods: new Map(vods.map((vod) => [vod.slug, vod])),
    multiChannel: channels.length > 1,
  }
}
