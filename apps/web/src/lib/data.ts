import { channels, createDb, games, vods } from '@owotv/db'
import { env } from 'cloudflare:workers'
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  lt,
  max,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm'

export const db = () => createDb(env.DB)

export interface GameRef {
  slug: string
  name: string
  coverUrl: string | null
}

export interface ChannelRef {
  slug: string
  displayName: string
  avatarUrl: string | null
}

export interface VodSummary {
  slug: string
  title: string
  streamedAt: Date
  durationS: number
  duration: string
  thumbnailUrl: string
  youtubeId: string
  hasChat: boolean
  game: GameRef | null
  channel: ChannelRef
}

export interface GameSummary extends GameRef {
  vodCount: number
  totalS: number
  latestAt: Date
}

export interface MonthSummary {
  slug: string
  label: string
  year: number
  month: number
  vodCount: number
}

export function formatDuration(totalSeconds: number) {
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export const youtubeThumbnail = (id: string) =>
  `https://img.youtube.com/vi/${id}/maxresdefault.jpg`

const vodColumns = {
  slug: vods.slug,
  title: vods.title,
  streamedAt: vods.streamedAt,
  durationS: vods.durationS,
  videoRef: vods.videoRef,
  thumbnailUrl: vods.thumbnailUrl,
  chatStatus: vods.chatStatus,
  gameSlug: games.slug,
  gameName: games.name,
  gameCoverUrl: games.coverUrl,
  channelSlug: channels.slug,
  channelName: channels.displayName,
  channelAvatarUrl: channels.avatarUrl,
}

const selectVods = () =>
  db()
    .select(vodColumns)
    .from(vods)
    .innerJoin(channels, eq(vods.channelId, channels.id))
    .leftJoin(games, eq(vods.primaryGameId, games.id))

type VodRow = Awaited<ReturnType<typeof selectVods>>[number]

function toSummary(row: VodRow): VodSummary {
  return {
    slug: row.slug,
    title: row.title,
    streamedAt: row.streamedAt,
    durationS: row.durationS,
    duration: formatDuration(row.durationS),
    thumbnailUrl: row.thumbnailUrl ?? youtubeThumbnail(row.videoRef),
    youtubeId: row.videoRef,
    hasChat: row.chatStatus === 'ready',
    game:
      row.gameSlug && row.gameName
        ? { slug: row.gameSlug, name: row.gameName, coverUrl: row.gameCoverUrl }
        : null,
    channel: {
      slug: row.channelSlug,
      displayName: row.channelName,
      avatarUrl: row.channelAvatarUrl,
    },
  }
}

export interface VodFilter {
  channelId?: number
  channelSlug?: string
  gameSlug?: string
  from?: Date
  to?: Date
}

function vodWhere(filter: VodFilter): SQL | undefined {
  return and(
    filter.channelId ? eq(vods.channelId, filter.channelId) : undefined,
    filter.channelSlug
      ? inArray(
          vods.channelId,
          db()
            .select({ id: channels.id })
            .from(channels)
            .where(eq(channels.slug, filter.channelSlug)),
        )
      : undefined,
    filter.gameSlug ? eq(games.slug, filter.gameSlug) : undefined,
    filter.from ? gte(vods.streamedAt, filter.from) : undefined,
    filter.to ? lt(vods.streamedAt, filter.to) : undefined,
  )
}

export type VodOrder = 'newest' | 'oldest' | 'longest' | 'shortest'

const vodOrderBy = (order: VodOrder = 'newest') => {
  switch (order) {
    case 'oldest':
      return [asc(vods.streamedAt), asc(vods.id)]
    case 'longest':
      return [desc(vods.durationS), desc(vods.streamedAt), desc(vods.id)]
    case 'shortest':
      return [asc(vods.durationS), desc(vods.streamedAt), desc(vods.id)]
    default:
      return [desc(vods.streamedAt), desc(vods.id)]
  }
}

export async function listVods(
  filter: VodFilter = {},
  page?: { limit: number; offset?: number; order?: VodOrder },
): Promise<VodSummary[]> {
  const query = selectVods()
    .where(vodWhere(filter))
    .orderBy(...vodOrderBy(page?.order))
  const rows = page
    ? await query.limit(page.limit).offset(page.offset ?? 0)
    : await query
  return rows.map(toSummary)
}

export async function countVods(filter: VodFilter = {}): Promise<number> {
  const [row] = await db()
    .select({ n: count() })
    .from(vods)
    .leftJoin(games, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
  return row?.n ?? 0
}

export interface FacetCount {
  value: string
  label: string
  count: number
}

/** What a facet counts: matching VODs, or the distinct games among them. */
export type FacetMeasure = 'vods' | 'games'

const measureOf = (measure: FacetMeasure) =>
  measure === 'games' ? countDistinct(vods.primaryGameId) : count()

/** How many VODs (or games) matching `filter` there are per channel. */
export async function countVodsByChannel(
  filter: VodFilter = {},
  measure: FacetMeasure = 'vods',
): Promise<FacetCount[]> {
  const n = measureOf(measure)
  const rows = await db()
    .select({ value: channels.slug, label: channels.displayName, count: n })
    .from(vods)
    .innerJoin(channels, eq(vods.channelId, channels.id))
    .leftJoin(games, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
    .groupBy(channels.id)
    .orderBy(desc(n), asc(channels.displayName))
  return rows.filter((r) => r.count > 0)
}

/** How many VODs matching `filter` there are per game, most first. */
export async function countVodsByGame(
  filter: VodFilter = {},
): Promise<FacetCount[]> {
  const rows = await db()
    .select({ value: games.slug, label: games.name, count: count() })
    .from(vods)
    .innerJoin(games, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
    .groupBy(games.id)
    .orderBy(desc(count()), asc(games.name))
  return rows
}

/** How many VODs (or games) matching `filter` there are per year, newest first. */
export async function countVodsByYear(
  filter: VodFilter = {},
  measure: FacetMeasure = 'vods',
): Promise<FacetCount[]> {
  const year = sql<string>`strftime('%Y', ${vods.streamedAt}, 'unixepoch')`
  const rows = await db()
    .select({ year, count: measureOf(measure) })
    .from(vods)
    .leftJoin(games, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
    .groupBy(year)
    .orderBy(desc(year))
  return rows
    .filter((r) => r.count > 0)
    .map(({ year, count }) => ({ value: year, label: year, count }))
}

export async function getVod(slug: string) {
  const [row] = await selectVods().where(eq(vods.slug, slug)).limit(1)
  return row ? toSummary(row) : undefined
}

export type GameOrder = 'recent' | 'streams' | 'hours' | 'name'

const gameOrderBy = (order: GameOrder = 'recent') => {
  switch (order) {
    case 'streams':
      return [desc(count(vods.id)), desc(max(vods.streamedAt)), asc(games.id)]
    case 'hours':
      return [
        desc(sum(vods.durationS)),
        desc(max(vods.streamedAt)),
        asc(games.id),
      ]
    case 'name':
      return [asc(sql`${games.name} collate nocase`), asc(games.id)]
    default:
      return [desc(max(vods.streamedAt)), asc(games.id)]
  }
}

/**
 * Games with at least one VOD matching `filter`. Counts and dates only
 * consider those VODs.
 */
export async function listGames(
  filter: VodFilter = {},
  page?: { limit: number; offset?: number; order?: GameOrder },
): Promise<GameSummary[]> {
  const query = db()
    .select({
      slug: games.slug,
      name: games.name,
      coverUrl: games.coverUrl,
      vodCount: count(vods.id),
      totalS: sum(vods.durationS).mapWith(Number),
      latestAt: max(vods.streamedAt),
    })
    .from(games)
    .innerJoin(vods, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
    .groupBy(games.id)
    .orderBy(...gameOrderBy(page?.order))
  const rows = page
    ? await query.limit(page.limit).offset(page.offset ?? 0)
    : await query
  return rows.map((r) => ({
    ...r,
    totalS: r.totalS ?? 0,
    latestAt: r.latestAt ?? new Date(0),
  }))
}

/** How many games have at least one VOD matching `filter`. */
export async function countGames(filter: VodFilter = {}): Promise<number> {
  const [row] = await db()
    .select({ n: countDistinct(vods.primaryGameId) })
    .from(vods)
    .leftJoin(games, eq(vods.primaryGameId, games.id))
    .where(vodWhere(filter))
  return row?.n ?? 0
}

export async function getGame(slug: string): Promise<GameRef | undefined> {
  const [row] = await db()
    .select({ slug: games.slug, name: games.name, coverUrl: games.coverUrl })
    .from(games)
    .where(eq(games.slug, slug))
    .limit(1)
  return row
}

const monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export function monthLabel(year: number, month: number) {
  return `${monthNames[month - 1]} ${year}`
}

export function monthSlug(year: number, month: number) {
  return `${monthNames[month - 1]!.toLowerCase()}-${year}`
}

export function parseMonthSlug(slug: string) {
  const match = slug.match(/^([a-z]+)-(\d{4})$/)
  const month = match
    ? monthNames.findIndex((m) => m.toLowerCase() === match[1]) + 1
    : 0
  if (!match || month === 0) return undefined
  const year = Number(match[2])
  return {
    year,
    month,
    label: monthLabel(year, month),
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month, 1)),
  }
}

export async function listMonths(): Promise<MonthSummary[]> {
  const ym = sql<string>`strftime('%Y-%m', ${vods.streamedAt}, 'unixepoch')`
  const rows = await db()
    .select({ ym, vodCount: count() })
    .from(vods)
    .groupBy(ym)
    .orderBy(desc(ym))
  return rows.map(({ ym, vodCount }) => {
    const [year, month] = ym.split('-').map(Number) as [number, number]
    return {
      year,
      month,
      vodCount,
      slug: monthSlug(year, month),
      label: monthLabel(year, month),
    }
  })
}
