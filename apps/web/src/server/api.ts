import { chatCacheTag, CONTENT_CACHE_TAG } from '@/lib/cache'
import {
  ChannelNotEmptyError,
  ConflictError,
  deleteChannel,
  createChannel,
  createEpisode,
  createSeason,
  createShow,
  deleteEpisode,
  deleteSeason,
  deleteShow,
  findEpisode,
  findShow,
  getApiEpisode,
  getApiShow,
  listApiShows,
  updateEpisode,
  updateSeason,
  updateShow,
  createVod,
  deleteChat,
  deleteVod,
  finalizeChat,
  findChannel,
  getApiVod,
  listApiVods,
  listChannels,
  NotFoundError,
  roleAllows,
  sha256Hex,
  toApiChannel,
  updateChannel,
  updateVod,
  verifyToken,
  getSiteSettings,
  isSiteSettingKey,
  replaceSiteSettings,
  resetSiteSetting,
  siteAssetExtension,
  updateSiteSettings,
  type Store,
  type TokenIdentity,
} from '@owotv/core'
import { channels, createDb, vods, type TokenRole } from '@owotv/db'
import {
  channelInput,
  chatManifest,
  createEpisodeInput,
  createSeasonInput,
  createShowInput,
  updateEpisodeInput,
  updateSeasonInput,
  updateShowInput,
  chatManifestKey,
  chatSegmentKey,
  chatUploadId,
  createVodInput,
  emoteSet,
  emoteSetKey,
  MAX_CHAT_SEGMENT_BYTES,
  MAX_EMOTE_SET_BYTES,
  updateChannelInput,
  updateVodInput,
  MAX_SITE_ASSET_BYTES,
  siteAssetFile,
  siteAssetKey,
  siteAssetPath,
  siteAssetTypes,
  siteSettingsBody,
  siteSettingsPatch,
} from '@owotv/shared'
import { eq } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { docsHtml, openApiSpec } from './openapi'
import { z, ZodError } from 'zod'

export const PURGE_HEADER = 'X-Owotv-Purge'

type ApiEnv = {
  Bindings: Env
  Variables: { token: TokenIdentity; store: Store }
}

const app = new Hono<ApiEnv>().basePath('/api')

class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 411 | 413,
    message: string,
  ) {
    super(message)
  }
}

app.use(async (c, next) => {
  c.set('store', { db: createDb(c.env.DB), bucket: c.env.BUCKET })
  await next()
})

function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return (
    err.message.includes('UNIQUE constraint failed') ||
    isUniqueViolation(err.cause)
  )
}

function intQuery(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  const n = raw?.trim() ? Number(raw) : fallback
  return Number.isFinite(n)
    ? Math.min(Math.max(Math.trunc(n), min), max)
    : fallback
}

app.onError((err, c) => {
  if (err instanceof HttpError)
    return c.json({ error: err.message }, err.status)
  if (err instanceof NotFoundError) return c.json({ error: err.message }, 404)
  if (err instanceof ChannelNotEmptyError) {
    return c.json(
      {
        error: err.message,
        slug: err.slug,
        vodCount: err.vodCount,
        showCount: err.showCount,
      },
      409,
    )
  }
  if (err instanceof ConflictError) {
    return c.json({ error: err.message, slug: err.slug }, 409)
  }
  if (err instanceof ZodError) {
    return c.json({ error: 'Invalid request body', issues: err.issues }, 400)
  }
  if (isUniqueViolation(err)) {
    return c.json({ error: 'That is already in use' }, 409)
  }
  console.error(err)
  return c.json({ error: 'Internal error' }, 500)
})

const requireRole = (role: TokenRole) =>
  createMiddleware<ApiEnv>(async (c, next) => {
    const header = c.req.header('Authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const identity = token ? await verifyToken(c.var.store.db, token) : null
    if (!identity) throw new HttpError(401, 'Missing or invalid API token')
    if (!roleAllows(identity.role, role)) {
      throw new HttpError(403, `This token needs the "${role}" role`)
    }
    c.set('token', identity)
    await next()
  })

function assertChannelAccess(token: TokenIdentity, channelId: number) {
  if (token.channelId !== null && token.channelId !== channelId) {
    throw new HttpError(403, 'This token is limited to another channel')
  }
}

/** Resolves a channel a token wants to put content in, checking access. */
async function targetChannel(c: Context<ApiEnv>, slug: string) {
  const channel = await findChannel(c.var.store.db, slug)
  if (!channel) throw new NotFoundError(`No channel "${slug}"`)
  assertChannelAccess(c.var.token, channel.id)
  return channel
}

async function showForWrite(c: Context<ApiEnv>, slug: string) {
  const show = await findShow(c.var.store.db, slug)
  if (!show) throw new NotFoundError(`No show "${slug}"`)
  assertChannelAccess(c.var.token, show.channelId)
  return show
}

async function vodForWrite(c: Context<ApiEnv>, slug: string) {
  const vod = await c.var.store.db.query.vods.findFirst({
    where: eq(vods.slug, slug),
    columns: { id: true, channelId: true },
  })
  if (!vod) throw new NotFoundError(`No VOD "${slug}"`)
  assertChannelAccess(c.var.token, vod.channelId)
  return vod
}

const purge = (c: Context<ApiEnv>, ...tags: string[]) =>
  c.header(PURGE_HEADER, tags.join(','))

async function serveObject(
  bucket: R2Bucket,
  key: string,
  request: Request,
  cacheControl: string,
  extraHeaders: Record<string, string> = {},
) {
  const object = await bucket.get(key, { onlyIf: request.headers })
  if (!object) return new Response('Not found', { status: 404 })

  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': cacheControl,
    ETag: object.httpEtag,
    ...extraHeaders,
  })
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  return new Response(object.body, { headers })
}

async function readLimitedBody(c: Context<ApiEnv>, limit: number) {
  const header = c.req.header('Content-Length') ?? ''
  if (!/^\d+$/.test(header)) {
    throw new HttpError(411, 'Content-Length is required')
  }
  const declared = Number(header)
  if (declared > limit) throw new HttpError(413, 'Request body is too large')
  const body = await c.req.arrayBuffer()
  if (body.byteLength > limit) {
    throw new HttpError(413, 'Request body is too large')
  }
  return body
}

async function readJson(c: Context<ApiEnv>): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON')
  }
}

app.get('/', (c) => c.redirect('/api/docs'))
app.get('/docs', (c) => c.html(docsHtml))
app.get('/openapi.json', (c) => c.json(openApiSpec(new URL(c.req.url).origin)))

app.get('/chat/:vod{[0-9a-z]+}/:file{(manifest|[0-9]+)\\.json}', (c) => {
  const { vod, file } = c.req.param()
  const name = file.replace('.json', '')
  const key =
    name === 'manifest'
      ? chatManifestKey(vod)
      : chatSegmentKey(vod, Number(name))
  return serveObject(
    c.env.BUCKET,
    key,
    c.req.raw,
    'public, max-age=300, stale-while-revalidate=86400',
  )
})

app.get(
  '/chat/:vod{[0-9a-z]+}/:upload{[0-9a-z]+}/:file{[0-9]+\\.json}',
  (c) => {
    const { vod, upload, file } = c.req.param()
    return serveObject(
      c.env.BUCKET,
      chatSegmentKey(vod, Number(file.replace('.json', '')), upload),
      c.req.raw,
      'public, max-age=300, stale-while-revalidate=86400',
    )
  },
)

app.get('/emotes/:file{[0-9a-f]{16}\\.json}', (c) =>
  serveObject(
    c.env.BUCKET,
    emoteSetKey(c.req.param('file').replace('.json', '')),
    c.req.raw,
    'public, max-age=31536000, immutable',
  ),
)

/** Site settings can only be changed by admins not limited to a channel. */
const requireSiteAdmin = createMiddleware<ApiEnv>(async (c, next) => {
  if (c.var.token.channelId !== null) {
    throw new HttpError(
      403,
      'Only admins not limited to a channel can change site settings',
    )
  }
  await next()
})

app.get('/site', async (c) => c.json(await getSiteSettings(c.var.store.db)))

/** For editors: `owotv site export` points `$schema` here. */
app.get('/site/schema.json', (c) =>
  c.json(z.toJSONSchema(siteSettingsPatch, { io: 'input' })),
)

app.patch('/site', requireRole('admin'), requireSiteAdmin, async (c) => {
  const patch = siteSettingsBody.parse(await readJson(c))
  const site = await updateSiteSettings(c.var.store.db, patch)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(site)
})

app.put('/site', requireRole('admin'), requireSiteAdmin, async (c) => {
  const body = siteSettingsBody.parse(await readJson(c))
  const site = await replaceSiteSettings(c.var.store.db, body)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(site)
})

app.get('/site/assets/:file', (c) => {
  const file = c.req.param('file')
  const ext = siteAssetExtension(file)
  if (!siteAssetFile.test(file) || !ext) {
    return c.text('Not found', 404)
  }
  return serveObject(
    c.env.BUCKET,
    siteAssetKey(file),
    c.req.raw,
    'public, max-age=31536000, immutable',
    {
      'Content-Type': siteAssetTypes[ext],
      'X-Content-Type-Options': 'nosniff',
      // SVGs can hold scripts. This keeps them inert when opened directly.
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  )
})

app.put(
  '/site/assets/:file',
  requireRole('admin'),
  requireSiteAdmin,
  async (c) => {
    const file = c.req.param('file')
    const ext = siteAssetExtension(file)
    if (!siteAssetFile.test(file) || !ext) {
      throw new HttpError(
        400,
        `Name the file <hash>.<ext>, with one of: ${Object.keys(siteAssetTypes).join(', ')}`,
      )
    }
    const body = new Uint8Array(await readLimitedBody(c, MAX_SITE_ASSET_BYTES))
    if ((await sha256Hex(body)).slice(0, 16) !== file.split('.')[0]) {
      throw new HttpError(400, 'File does not match its hash')
    }
    const key = siteAssetKey(file)
    if (!(await c.env.BUCKET.head(key))) {
      await c.env.BUCKET.put(key, body, {
        httpMetadata: { contentType: siteAssetTypes[ext] },
      })
    }
    return c.json({ path: siteAssetPath(file) })
  },
)

app.delete('/site/:key', requireRole('admin'), requireSiteAdmin, async (c) => {
  const key = c.req.param('key')
  if (!isSiteSettingKey(key)) {
    throw new NotFoundError(`No site setting "${key}"`)
  }
  const site = await resetSiteSetting(c.var.store.db, key)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(site)
})

app.get('/me', requireRole('read'), async (c) => {
  const { token, store } = c.var
  const channel = token.channelId
    ? await store.db.query.channels.findFirst({
        where: eq(channels.id, token.channelId),
        columns: { slug: true },
      })
    : undefined
  return c.json({
    name: token.name,
    role: token.role,
    channel: channel?.slug ?? null,
  })
})

app.get('/channels', async (c) => c.json(await listChannels(c.var.store.db)))

app.post('/channels', requireRole('admin'), async (c) => {
  if (c.var.token.channelId !== null) {
    throw new HttpError(403, 'This token is limited to one channel')
  }
  const channel = await createChannel(
    c.var.store.db,
    channelInput.parse(await readJson(c)),
  )
  purge(c, CONTENT_CACHE_TAG)
  return c.json(channel, 201)
})

app.get('/channels/:slug', async (c) => {
  const channel = await findChannel(c.var.store.db, c.req.param('slug'))
  if (!channel) throw new NotFoundError(`No channel "${c.req.param('slug')}"`)
  return c.json(toApiChannel(channel))
})

app.patch('/channels/:slug', requireRole('admin'), async (c) => {
  const db = c.var.store.db
  const channel = await findChannel(db, c.req.param('slug'))
  if (!channel) throw new NotFoundError(`No channel "${c.req.param('slug')}"`)
  assertChannelAccess(c.var.token, channel.id)
  const input = updateChannelInput.parse(await readJson(c))
  if (c.var.token.channelId !== null && input.slug) {
    const owner = await findChannel(db, input.slug)
    if (owner && owner.id !== channel.id) {
      throw new ConflictError(
        `"${input.slug}" belongs to channel "${owner.slug}"`,
        owner.slug,
      )
    }
  }
  const updated = await updateChannel(db, channel, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(updated)
})

app.delete('/channels/:slug', requireRole('admin'), async (c) => {
  if (c.var.token.channelId !== null) {
    throw new HttpError(
      403,
      'Only admins not limited to a channel can delete channels',
    )
  }
  const db = c.var.store.db
  const channel = await findChannel(db, c.req.param('slug'))
  if (!channel) throw new NotFoundError(`No channel "${c.req.param('slug')}"`)
  const moveTo = c.req.query('moveTo')
  const target = moveTo ? await findChannel(db, moveTo) : undefined
  if (moveTo && !target) throw new NotFoundError(`No channel "${moveTo}"`)
  await deleteChannel(db, channel, { moveToId: target?.id })
  purge(c, CONTENT_CACHE_TAG)
  return c.body(null, 204)
})

app.get('/vods', async (c) => {
  const db = c.var.store.db
  const slug = c.req.query('channel')
  const channel = slug ? await findChannel(db, slug) : undefined
  if (slug && !channel) throw new NotFoundError(`No channel "${slug}"`)
  const limit = intQuery(c.req.query('limit'), 50, 1, 500)
  const offset = intQuery(c.req.query('offset'), 0, 0, 1e5)
  return c.json(
    await listApiVods(db, { channelId: channel?.id, limit, offset }),
  )
})

app.get('/vods/:slug', async (c) => {
  const vod = await getApiVod(c.var.store.db, c.req.param('slug'))
  if (!vod) throw new NotFoundError(`No VOD "${c.req.param('slug')}"`)
  return c.json(vod)
})

app.post('/vods', requireRole('write'), async (c) => {
  const input = createVodInput.parse(await readJson(c))
  const channel = await findChannel(c.var.store.db, input.channel)
  if (!channel) throw new NotFoundError(`No channel "${input.channel}"`)
  assertChannelAccess(c.var.token, channel.id)
  const vod = await createVod(c.var.store.db, channel.id, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(vod, 201)
})

app.patch('/vods/:slug', requireRole('write'), async (c) => {
  const slug = c.req.param('slug')
  await vodForWrite(c, slug)
  const input = updateVodInput.parse(await readJson(c))
  const target = input.channel
    ? await targetChannel(c, input.channel)
    : undefined
  const vod = await updateVod(c.var.store.db, slug, input, target?.id)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(vod)
})

app.delete('/vods/:slug', requireRole('write'), async (c) => {
  const slug = c.req.param('slug')
  await vodForWrite(c, slug)
  await deleteVod(c.var.store, slug)
  purge(c, CONTENT_CACHE_TAG, chatCacheTag(slug))
  return c.body(null, 204)
})

app.get('/shows', async (c) => {
  const db = c.var.store.db
  const slug = c.req.query('channel')
  const channel = slug ? await findChannel(db, slug) : undefined
  if (slug && !channel) throw new NotFoundError(`No channel "${slug}"`)
  return c.json(await listApiShows(db, { channelId: channel?.id }))
})

app.get('/shows/:show', async (c) => {
  const show = await getApiShow(c.var.store.db, c.req.param('show'))
  if (!show) throw new NotFoundError(`No show "${c.req.param('show')}"`)
  return c.json(show)
})

app.post('/shows', requireRole('write'), async (c) => {
  const input = createShowInput.parse(await readJson(c))
  const channel = await targetChannel(c, input.channel)
  const show = await createShow(c.var.store.db, channel.id, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(show, 201)
})

app.patch('/shows/:show', requireRole('write'), async (c) => {
  const slug = c.req.param('show')
  await showForWrite(c, slug)
  const input = updateShowInput.parse(await readJson(c))
  const target = input.channel
    ? await targetChannel(c, input.channel)
    : undefined
  const show = await updateShow(c.var.store.db, slug, input, target?.id)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(show)
})

app.delete('/shows/:show', requireRole('write'), async (c) => {
  const slug = c.req.param('show')
  await showForWrite(c, slug)
  await deleteShow(c.var.store.db, slug)
  purge(c, CONTENT_CACHE_TAG)
  return c.body(null, 204)
})

app.post('/shows/:show/seasons', requireRole('write'), async (c) => {
  const slug = c.req.param('show')
  await showForWrite(c, slug)
  const input = createSeasonInput.parse(await readJson(c))
  const show = await createSeason(c.var.store.db, slug, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(show, 201)
})

app.patch('/shows/:show/seasons/:season', requireRole('write'), async (c) => {
  const { show: slug, season } = c.req.param()
  await showForWrite(c, slug)
  const input = updateSeasonInput.parse(await readJson(c))
  const show = await updateSeason(c.var.store.db, slug, season, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(show)
})

app.delete('/shows/:show/seasons/:season', requireRole('write'), async (c) => {
  const { show: slug, season } = c.req.param()
  await showForWrite(c, slug)
  await deleteSeason(c.var.store.db, slug, season)
  purge(c, CONTENT_CACHE_TAG)
  return c.body(null, 204)
})

app.post(
  '/shows/:show/seasons/:season/episodes',
  requireRole('write'),
  async (c) => {
    const { show: slug, season } = c.req.param()
    await showForWrite(c, slug)
    const input = createEpisodeInput.parse(await readJson(c))
    const episode = await createEpisode(c.var.store.db, slug, season, input)
    purge(c, CONTENT_CACHE_TAG)
    return c.json(episode, 201)
  },
)

app.get('/episodes/:episode', async (c) => {
  const episode = await getApiEpisode(c.var.store.db, c.req.param('episode'))
  if (!episode) {
    throw new NotFoundError(`No episode "${c.req.param('episode')}"`)
  }
  return c.json(episode)
})

async function episodeForWrite(c: Context<ApiEnv>, slug: string) {
  const found = await findEpisode(c.var.store.db, slug)
  if (!found) throw new NotFoundError(`No episode "${slug}"`)
  assertChannelAccess(c.var.token, found.show.channelId)
  return found
}

app.patch('/episodes/:episode', requireRole('write'), async (c) => {
  const slug = c.req.param('episode')
  await episodeForWrite(c, slug)
  const input = updateEpisodeInput.parse(await readJson(c))
  const episode = await updateEpisode(c.var.store.db, slug, input)
  purge(c, CONTENT_CACHE_TAG)
  return c.json(episode)
})

app.delete('/episodes/:episode', requireRole('write'), async (c) => {
  const slug = c.req.param('episode')
  await episodeForWrite(c, slug)
  await deleteEpisode(c.var.store.db, slug)
  purge(c, CONTENT_CACHE_TAG)
  return c.body(null, 204)
})

app.put(
  '/vods/:slug/chat/:segment{[0-9]+}',
  requireRole('write'),
  async (c) => {
    const slug = c.req.param('slug')
    await vodForWrite(c, slug)
    const upload = chatUploadId.optional().parse(c.req.query('upload'))
    const body = await readLimitedBody(c, MAX_CHAT_SEGMENT_BYTES)
    await c.env.BUCKET.put(
      chatSegmentKey(slug, Number(c.req.param('segment')), upload),
      body,
      { httpMetadata: { contentType: 'application/json' } },
    )
    return c.body(null, 204)
  },
)

app.put('/vods/:slug/chat/manifest', requireRole('write'), async (c) => {
  const slug = c.req.param('slug')
  await vodForWrite(c, slug)
  const manifest = chatManifest.parse(await readJson(c))
  await finalizeChat(c.var.store, slug, manifest)
  purge(c, CONTENT_CACHE_TAG, chatCacheTag(slug))
  return c.json(await getApiVod(c.var.store.db, slug))
})

app.delete('/vods/:slug/chat', requireRole('write'), async (c) => {
  const slug = c.req.param('slug')
  await vodForWrite(c, slug)
  await deleteChat(c.var.store, slug)
  purge(c, CONTENT_CACHE_TAG, chatCacheTag(slug))
  return c.body(null, 204)
})

app.put('/emotes/:hash{[0-9a-f]{16}}', requireRole('write'), async (c) => {
  const hash = c.req.param('hash')
  const body = new TextDecoder().decode(
    await readLimitedBody(c, MAX_EMOTE_SET_BYTES),
  )
  if ((await sha256Hex(body)).slice(0, 16) !== hash) {
    throw new HttpError(400, 'Emote set does not match its hash')
  }
  try {
    emoteSet.parse(JSON.parse(body))
  } catch (err) {
    if (err instanceof ZodError) throw err
    throw new HttpError(400, 'Request body is not valid JSON')
  }
  const key = emoteSetKey(hash)
  if (!(await c.env.BUCKET.head(key))) {
    await c.env.BUCKET.put(key, body, {
      httpMetadata: { contentType: 'application/json' },
    })
  }
  return c.body(null, 204)
})

export default app
