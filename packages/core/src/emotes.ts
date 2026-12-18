import type { EmoteSet } from '@owotv/shared'
import { withTimeout } from './signal'

interface SevenTvResponse {
  errors?: Array<{ message: string }>
  data?: {
    users?: {
      userByConnection?: {
        style?: { activeEmoteSetId?: string | null }
        emoteSets?: Array<{
          id: string
          emotes?: { items?: Array<{ id: string; alias: string }> }
        }>
      } | null
    }
  }
}

const query = `
  query($id: String!) {
    users {
      userByConnection(platform: TWITCH, platformId: $id) {
        style { activeEmoteSetId }
        emoteSets { id emotes { items { id alias } } }
      }
    }
  }
`

export async function fetchSevenTvEmotes(
  twitchId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<EmoteSet> {
  const res = await fetch('https://7tv.io/v4/gql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { id: twitchId } }),
    signal: withTimeout(opts.signal, 20_000),
  })
  if (!res.ok) throw new Error(`7TV request failed: ${res.status}`)

  const json = (await res.json()) as SevenTvResponse
  if (json.errors?.length) {
    throw new Error(`7TV: ${json.errors.map((e) => e.message).join(', ')}`)
  }
  const user = json.data?.users?.userByConnection
  const activeId = user?.style?.activeEmoteSetId
  const set = user?.emoteSets?.find((s) => s.id === activeId)

  const emotes: EmoteSet = {}
  for (const e of set?.emotes?.items ?? []) {
    emotes[e.alias] = { provider: '7tv', id: e.id }
  }
  return emotes
}

export async function sha256Hex(data: string | Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    typeof data === 'string' ? new TextEncoder().encode(data) : data,
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function encodeEmoteSet(
  emotes: EmoteSet,
): Promise<{ hash: string; body: string } | null> {
  const entries = Object.entries(emotes).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  if (!entries.length) return null
  const body = JSON.stringify(Object.fromEntries(entries))
  return { hash: (await sha256Hex(body)).slice(0, 16), body }
}
