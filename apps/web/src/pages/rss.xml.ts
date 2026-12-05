import rss from '@astrojs/rss'
import { listVods } from '@/lib/data'
import { getSite } from '@/lib/site'
import type { APIContext } from 'astro'

export async function GET(context: APIContext) {
  const [vods, site] = await Promise.all([
    listVods({}, { limit: 50 }),
    getSite(context.locals),
  ])

  return rss({
    title: site.name,
    description: site.description,
    site: context.url.origin,
    stylesheet: '/pretty-feed-v3.xsl',
    items: vods.map((vod) => {
      const game = vod.game?.name ?? 'Other'
      return {
        title: vod.title,
        link: `/watch/${vod.slug}/`,
        pubDate: vod.streamedAt,
        description: `A stream that lasted ${vod.duration} while playing ${game}.`,
        categories: [game],
        image: vod.thumbnailUrl,
      }
    }),
  })
}
