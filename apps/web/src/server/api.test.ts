import { ApiClient, createToken, uploadChat } from '@owotv/core'
import { channels, createDb } from '@owotv/db'
import type { TwitchDownloaderChat } from '@owotv/shared'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import app from './api'
import { createTestEnv } from './test-env'

const realFetch = globalThis.fetch
let env: ReturnType<typeof createTestEnv>
let admin: ApiClient
let intercept: (request: Request) => Response | undefined

const send = (request: Request) =>
  app.fetch(request, env as unknown as Env) as Promise<Response>
const get = (path: string) => send(new Request(`https://owo.test${path}`))

beforeEach(async () => {
  env = createTestEnv()
  intercept = () => undefined
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const request = new Request(input, init)
    if (typeof init?.body === 'string') {
      request.headers.set(
        'Content-Length',
        String(new TextEncoder().encode(init.body).length),
      )
    }
    return intercept(request) ?? send(request)
  }) as typeof fetch
  admin = new ApiClient(
    'https://owo.test',
    await createToken(createDb(env.DB), { name: 'test', role: 'admin' }),
  )
  await admin.createChannel({ slug: 'one', displayName: 'One' })
  await admin.createChannel({ slug: 'two', displayName: 'Two' })
})

afterEach(() => {
  globalThis.fetch = realFetch
})

const scopedTo = async (slug: string, role: 'write' | 'admin') => {
  const db = createDb(env.DB)
  const channel = await db.query.channels.findFirst({
    where: eq(channels.slug, slug),
  })
  return new ApiClient(
    'https://owo.test',
    await createToken(db, { name: slug, role, channelId: channel!.id }),
  )
}

const newVod = (channel = 'one') =>
  admin.createVod({
    channel,
    title: 'Stream',
    streamDate: '2026-01-01',
    durationS: 7200,
    youtubeId: 'abcdefghijk',
  })

const chat = (...bodies: string[]): TwitchDownloaderChat => ({
  comments: bodies.map((body, i) => ({
    content_offset_seconds: i * 3600,
    commenter: { name: 'a', display_name: 'A' },
    message: { body },
  })),
})

async function replay(slug: string) {
  const manifest = (await (
    await get(`/api/chat/${slug}/manifest.json`)
  ).json()) as { segments: number[]; upload?: string }
  const bodies: unknown[] = []
  for (const [n, count] of manifest.segments.entries()) {
    if (!count) continue
    const base = manifest.upload ? `${slug}/${manifest.upload}` : slug
    const res = await get(`/api/chat/${base}/${n}.json`)
    expect(res.status).toBe(200)
    const seg = (await res.json()) as { messages: [number, number, unknown][] }
    bodies.push(...seg.messages.map((m) => m[2]))
  }
  return bodies.flat()
}

describe('chat uploads', () => {
  test('replace the old chat and clean it up', async () => {
    const vod = await newVod()
    await uploadChat(admin, vod, chat('old 1', 'old 2'))
    const { vod: updated } = await uploadChat(
      admin,
      await admin.getVod(vod.slug),
      chat('new'),
    )
    expect(updated.chatStatus).toBe('ready')
    expect(updated.chatMessageCount).toBe(1)
    expect(await replay(vod.slug)).toEqual(['new'])
    expect(env.BUCKET.objects.size).toBe(2)
  })

  test('keep the old chat when the new one fails partway', async () => {
    const vod = await newVod()
    await uploadChat(admin, vod, chat('old 1', 'old 2'))
    intercept = (request) =>
      request.method === 'PUT' && /\/chat\/1\b/.test(request.url)
        ? Response.json({ error: 'nope' }, { status: 503 })
        : undefined
    const current = await admin.getVod(vod.slug)
    await expect(
      uploadChat(admin, current, chat('new 1', 'new 2')),
    ).rejects.toThrow('nope')
    intercept = () => undefined
    expect(await replay(vod.slug)).toEqual(['old 1', 'old 2'])
    expect((await admin.getVod(vod.slug)).chatStatus).toBe('ready')
  })

  test('refuse to replace a chat with an empty one', async () => {
    const vod = await newVod()
    await uploadChat(admin, vod, chat('old'))
    const current = await admin.getVod(vod.slug)
    await expect(uploadChat(admin, current, chat())).rejects.toThrow(
      'no messages',
    )
    expect(await replay(vod.slug)).toEqual(['old'])
  })

  test('stop when cancelled, keeping the old chat', async () => {
    const vod = await newVod()
    await uploadChat(admin, vod, chat('old'))
    const ctrl = new AbortController()
    intercept = (request) => {
      if (request.method === 'PUT') ctrl.abort()
      return undefined
    }
    const current = await admin.getVod(vod.slug)
    await expect(
      uploadChat(admin, current, chat('new 1', 'new 2'), {
        signal: ctrl.signal,
      }),
    ).rejects.toThrow()
    expect(await replay(vod.slug)).toEqual(['old'])
  })

  test('still work without an upload id', async () => {
    const vod = await newVod()
    const seg = { v: 1, segment: 0, users: [], messages: [[0, 0, ['hi']]] }
    await admin.putChatSegment(vod.slug, 0, JSON.stringify(seg))
    await admin.finalizeChat(vod.slug, {
      v: 1,
      segmentSeconds: 3600,
      durationS: 7200,
      messageCount: 1,
      segments: [1],
      emoteSet: null,
    })
    expect(await replay(vod.slug)).toEqual(['hi'])
  })
})

test('a VOD can be deleted again after its chat cleanup fails', async () => {
  const vod = await newVod()
  await uploadChat(admin, vod, chat('old'))
  env.BUCKET.failDeletes = true
  await expect(admin.deleteVod(vod.slug)).rejects.toThrow('Internal error')
  env.BUCKET.failDeletes = false
  await admin.deleteVod(vod.slug)
  expect(env.BUCKET.objects.size).toBe(0)
  await expect(admin.getVod(vod.slug)).rejects.toThrow('No VOD')
})

test('tokens limited to a channel can’t touch another one', async () => {
  const vod = await newVod('one')
  const two = await scopedTo('two', 'write')
  await expect(two.deleteVod(vod.slug)).rejects.toThrow('another channel')
  await expect(
    two.createChannel({ slug: 'x', displayName: 'X' }),
  ).rejects.toThrow('admin')
  await expect(
    new ApiClient('https://owo.test').deleteVod(vod.slug),
  ).rejects.toThrow('API token')
})

test('a channel’s old slug is only up for grabs to site admins', async () => {
  await admin.updateChannel('one', { slug: 'renamed' })
  const two = await scopedTo('two', 'admin')
  await expect(two.updateChannel('two', { slug: 'one' })).rejects.toThrow(
    'belongs to channel "renamed"',
  )
  expect((await admin.getChannel('one')).slug).toBe('renamed')
  await admin.updateChannel('two', { slug: 'one' })
  expect((await admin.getChannel('one')).displayName).toBe('Two')
})

test('odd paging values don’t break the VOD list', async () => {
  await newVod()
  for (const q of [
    'limit=1.5',
    'offset=0.5',
    'limit=x',
    'limit=0',
    'limit=1e99',
  ]) {
    expect((await get(`/api/vods?${q}`)).status).toBe(200)
  }
})

test('shows with many seasons can be read and deleted', async () => {
  await admin.createShow({ channel: 'one', name: 'Show' })
  for (let i = 0; i < 101; i++) {
    await admin.createSeason('show', { title: `Season ${i}`, slug: `s${i}` })
  }
  await admin.createEpisode('show', 's100', {
    title: 'Ep',
    youtubeId: 'abcdefghijk',
    airDate: '2026-01-01',
    durationS: 60,
  })
  const show = await admin.getShow('show')
  expect(show.seasons.at(-1)!.episodes).toHaveLength(1)
  await admin.deleteShow('show')
  await expect(admin.getShow('show')).rejects.toThrow('No show')
})

test('chapters of the same game share one game', async () => {
  const vod = await admin.createVod({
    channel: 'one',
    title: 'Variety',
    streamDate: '2026-01-01',
    durationS: 7200,
    youtubeId: 'abcdefghijk',
    chapters: [
      { name: 'A', twitchGameId: '1', startS: 0 },
      { name: 'B', twitchGameId: '2', startS: 3000 },
      { name: 'A', twitchGameId: '1', startS: 4000 },
    ],
  })
  expect(vod.game).toBe('A')
})
