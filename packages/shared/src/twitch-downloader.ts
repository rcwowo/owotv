import {
  CHAT_FORMAT_VERSION,
  pickSegmentSeconds,
  segmentForTime,
  type ChatFragment,
  type ChatManifest,
  type ChatSegment,
  type ChatUser,
} from './chat'

export interface TwitchDownloaderComment {
  _id?: string
  created_at?: string
  content_offset_seconds: number
  /** Missing for deleted accounts. */
  commenter: { display_name: string; name: string; _id?: string } | null
  message: {
    body: string
    user_color?: string | null
    user_badges?: Array<{ _id: string; version: string }> | null
    fragments?: Array<{
      text: string
      emoticon: { emoticon_id: string } | null
    }> | null
  }
}

export interface TwitchDownloaderChapter {
  startMilliseconds: number
  gameId?: string | null
  gameDisplayName?: string | null
  gameBoxArtUrl?: string | null
}

export interface TwitchDownloaderChat {
  comments: TwitchDownloaderComment[]
  streamer?: { name: string; login?: string; id: number | string }
  video?: {
    id?: string
    title?: string
    created_at?: string
    length?: number
    game?: string | null
    chapters?: TwitchDownloaderChapter[]
  }
}

export interface ChatArchive {
  manifest: ChatManifest
  segments: ChatSegment[]
}

export interface BuildChatArchiveOptions {
  durationS?: number
  segmentSeconds?: number
  emoteSet?: string | null
  upload?: string
}

function toFragments(c: TwitchDownloaderComment): ChatFragment[] {
  const frags = c.message.fragments
  if (!frags?.length) return [c.message.body]
  const out: ChatFragment[] = []
  for (const f of frags) {
    if (f.emoticon) {
      out.push([f.text, f.emoticon.emoticon_id])
    } else if (typeof out.at(-1) === 'string') {
      out[out.length - 1] += f.text
    } else {
      out.push(f.text)
    }
  }
  return out
}

export function buildChatArchive(
  chat: TwitchDownloaderChat,
  opts: BuildChatArchiveOptions = {},
): ChatArchive {
  const comments = chat.comments
    .flatMap((c) =>
      c.commenter
        ? [
            {
              ...c,
              commenter: c.commenter,
              content_offset_seconds: Math.max(0, c.content_offset_seconds),
            },
          ]
        : [],
    )
    .sort((a, b) => a.content_offset_seconds - b.content_offset_seconds)
  const lastOffset = comments.at(-1)?.content_offset_seconds ?? 0
  const durationS = Math.ceil(
    opts.durationS ?? chat.video?.length ?? lastOffset,
  )
  const segmentSeconds =
    opts.segmentSeconds ?? pickSegmentSeconds(comments.length, durationS)
  const segmentTotal = Math.max(
    1,
    Math.ceil(Math.max(durationS, lastOffset + 1) / segmentSeconds),
  )

  const built = new Map<
    number,
    { seg: ChatSegment; userIndex: Map<string, number> }
  >()

  for (const c of comments) {
    const n = segmentForTime(c.content_offset_seconds, segmentSeconds)
    let entry = built.get(n)
    if (!entry) {
      entry = {
        seg: { v: CHAT_FORMAT_VERSION, segment: n, users: [], messages: [] },
        userIndex: new Map(),
      }
      built.set(n, entry)
    }

    const user: ChatUser = {
      login: c.commenter.name,
      name: c.commenter.display_name,
      badges: (c.message.user_badges ?? []).map((b) => [b._id, b.version]),
    }
    if (c.message.user_color) user.color = c.message.user_color

    const userKey = JSON.stringify([
      user.login,
      user.name,
      user.color,
      user.badges,
    ])
    let ui = entry.userIndex.get(userKey)
    if (ui === undefined) {
      ui = entry.seg.users.push(user) - 1
      entry.userIndex.set(userKey, ui)
    }

    const offset = Math.round(c.content_offset_seconds * 1000) / 1000
    entry.seg.messages.push([offset, ui, toFragments(c)])
  }

  const counts = Array.from(
    { length: segmentTotal },
    (_, n) => built.get(n)?.seg.messages.length ?? 0,
  )

  return {
    manifest: {
      v: CHAT_FORMAT_VERSION,
      segmentSeconds,
      durationS,
      messageCount: comments.length,
      segments: counts,
      emoteSet: opts.emoteSet ?? null,
      ...(opts.upload ? { upload: opts.upload } : {}),
    },
    segments: [...built.values()]
      .map((e) => e.seg)
      .sort((a, b) => a.segment - b.segment),
  }
}
