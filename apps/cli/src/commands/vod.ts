import { importVod, parseDuration, parseYouTubeId } from '@owotv/core'
import type { UpdateVodInput } from '@owotv/shared'
import { parseArgs } from 'node:util'
import { apiClient } from '../config'
import { loadChat } from '../chat-source'
import { confirm, output, table } from '../output'
import { runGroup, type CommandGroup } from './types'

const json = { json: { type: 'boolean', default: false } } as const

const commands: CommandGroup = {
  list: {
    summary: 'List VODs, newest first',
    usage:
      'owotv vod list [--channel <slug>] [--limit <n>] [--offset <n>] [--json]',
    async run(argv) {
      const { values } = parseArgs({
        args: argv,
        options: {
          ...json,
          channel: { type: 'string' },
          limit: { type: 'string', default: '25' },
          offset: { type: 'string', default: '0' },
        },
      })
      const out = output(values.json)
      for (const key of ['limit', 'offset'] as const) {
        if (!/^\d+$/.test(values[key])) {
          throw new Error(`--${key} must be a whole number.`)
        }
      }
      const vods = await (
        await apiClient()
      ).listVods({
        channel: values.channel,
        limit: Number(values.limit),
        offset: Number(values.offset),
      })
      out.result(vods, () =>
        table(
          vods.map((v) => ({
            ...v,
            chat: v.chatStatus === 'ready' ? v.chatMessageCount : v.chatStatus,
            title: v.title.length > 60 ? `${v.title.slice(0, 57)}...` : v.title,
          })),
          ['slug', 'streamDate', 'channel', 'chat', 'title'],
        ),
      )
      return 0
    },
  },
  add: {
    summary: 'Import a stream from Twitch or a chat file',
    usage: `owotv vod add (--twitch <url|id> | --chat <file.json>) --youtube <url> [options]

Title, date, length, game chapters and channel come from Twitch or the chat file.
  --twitch <url|id>  Download chat straight from a Twitch VOD
  --chat <file>      Use a TwitchDownloader chat JSON file instead
  --channel <slug>   Channel to add it to (default: matched from the file)
  --title <text>     Override the stream title
  --date YYYY-MM-DD  Override the stream date
  --tz <zone>        Time zone used to work out the date (default: this machine's)
  --no-emotes        Skip the 7TV emote snapshot
  --json             Print only the result as JSON`,
    async run(argv) {
      const { values } = parseArgs({
        args: argv,
        options: {
          ...json,
          chat: { type: 'string' },
          twitch: { type: 'string' },
          youtube: { type: 'string' },
          channel: { type: 'string' },
          title: { type: 'string' },
          date: { type: 'string' },
          tz: { type: 'string' },
          'no-emotes': { type: 'boolean', default: false },
        },
      })
      const out = output(values.json)
      if (!values.youtube) throw new Error('Pass --youtube <url>.')
      if (!values.chat === !values.twitch) {
        throw new Error('Pass either --twitch <url|id> or --chat <file.json>.')
      }
      const client = await apiClient({ auth: true })
      const chat = await loadChat(
        { file: values.chat, twitch: values.twitch },
        { onEvent: out.onEvent },
      )
      if (!chat)
        throw new Error('Pass --twitch <url|id> or --chat <file.json>.')
      const { vod, messageCount } = await importVod(client, chat, {
        youtube: values.youtube,
        channel: values.channel,
        title: values.title,
        streamDate: values.date,
        timeZone: values.tz,
        emotes: !values['no-emotes'],
        onEvent: out.onEvent,
      })
      out.result(vod, () =>
        out.log(
          `\nAdded ${vod.slug}: ${vod.title}\n  ${client.baseUrl}/watch/${vod.slug}\n  ${messageCount} chat messages`,
        ),
      )
      return 0
    },
  },
  edit: {
    summary: 'Change a VOD’s details',
    usage:
      'owotv vod edit <slug> [--title <text>] [--date YYYY-MM-DD] [--youtube <url>] [--duration H:MM:SS] [--thumbnail <url|none>] [--channel <slug>]\n\n--channel moves the VOD to another channel (needs a token for both).',
    async run(argv) {
      const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
          ...json,
          title: { type: 'string' },
          date: { type: 'string' },
          youtube: { type: 'string' },
          duration: { type: 'string' },
          thumbnail: { type: 'string' },
          channel: { type: 'string' },
        },
      })
      const out = output(values.json)
      const slug = positionals[0]
      if (!slug) throw new Error('Pass the VOD slug.')
      const input: UpdateVodInput = {}
      const given = (flag: string, value: string | undefined) => {
        if (value === undefined) return undefined
        const trimmed = value.trim()
        if (!trimmed) throw new Error(`--${flag} can’t be empty.`)
        return trimmed
      }
      const channel = given('channel', values.channel)
      const title = given('title', values.title)
      const date = given('date', values.date)
      const youtube = given('youtube', values.youtube)
      const duration = given('duration', values.duration)
      if (channel !== undefined) input.channel = channel
      if (title !== undefined) input.title = title
      if (date !== undefined) input.streamDate = date
      if (youtube !== undefined) input.youtubeId = parseYouTubeId(youtube)
      if (duration !== undefined) input.durationS = parseDuration(duration)
      if (values.thumbnail !== undefined) {
        const thumbnail = values.thumbnail.trim()
        input.thumbnailUrl =
          !thumbnail || thumbnail === 'none' ? null : thumbnail
      }
      if (!Object.keys(input).length) throw new Error('Nothing to change.')
      const vod = await (await apiClient({ auth: true })).updateVod(slug, input)
      out.result(vod, () => out.log(`Updated ${vod.slug}.`))
      return 0
    },
  },
  rm: {
    summary: 'Delete a VOD and its chat',
    usage: 'owotv vod rm <slug> [--yes] [--json]',
    async run(argv) {
      const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: { ...json, yes: { type: 'boolean', default: false } },
      })
      const out = output(values.json)
      const slug = positionals[0]
      if (!slug) throw new Error('Pass the VOD slug.')
      const client = await apiClient({ auth: true })
      const vod = await client.getVod(slug)
      await confirm(`Delete "${vod.title}" (${slug}) and its chat?`, values.yes)
      await client.deleteVod(slug)
      out.result({ slug, deleted: true }, () => out.log(`Deleted ${slug}.`))
      return 0
    },
  },
}

export const vod = {
  summary: 'List, import, edit or delete VODs',
  usage: 'owotv vod <list|add|edit|rm>',
  run: (argv: string[]) => runGroup(commands, 'vod', argv),
}
