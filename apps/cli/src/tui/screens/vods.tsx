import { useTerminalDimensions } from '@opentui/react'
import type { ApiVod } from '@owotv/shared'
import { useMemo, useState } from 'react'
import {
  ErrorText,
  Frame,
  Loading,
  SelectList,
  Text,
  TextInput,
  useBodyHeight,
  type ListItem,
} from '../components'
import { useApp, useClient, useKeys, useScreenActive } from '../context'
import { useAsync } from '../hooks'
import { formatDuration } from './vod'

export async function listAllVods(
  client: ReturnType<typeof useClient>,
): Promise<ApiVod[]> {
  const all: ApiVod[] = []
  for (;;) {
    const page = await client.listVods({ limit: 500, offset: all.length })
    all.push(...page)
    if (page.length < 500) return all
  }
}

const chatLabel = (v: ApiVod) =>
  v.chatStatus === 'ready'
    ? `${v.chatMessageCount.toLocaleString()} msgs`
    : v.chatStatus === 'none'
      ? 'no chat'
      : v.chatStatus

export function Vods() {
  const { push, pop, revision, canWrite } = useApp()
  const client = useClient()
  const vods = useAsync(() => listAllVods(client), [client, revision])
  const [filter, setFilter] = useState('')
  const [filtering, setFiltering] = useState(false)
  const active = useScreenActive()
  const [cursor, setCursor] = useState(0)
  const { width } = useTerminalDimensions()
  const height = useBodyHeight(filtering || filter ? 3 : 1)

  useKeys(
    (input, key) => {
      if (input === '/') setFiltering(true)
      else if (input === 'r') vods.reload()
      else if (input === 'n' && canWrite()) push({ name: 'import' })
      else if (key.escape) {
        if (filter) setFilter('')
        else pop()
      }
    },
    { isActive: !filtering },
  )
  useKeys(
    (_, key) => {
      if (key.escape) {
        setFilter('')
        setFiltering(false)
      }
    },
    { isActive: filtering },
  )

  const multiChannel = new Set(vods.data?.map((v) => v.channel)).size > 1
  const items = useMemo<ListItem<ApiVod>[]>(() => {
    const q = filter.trim().toLowerCase()
    return (vods.data ?? [])
      .filter(
        (v) =>
          !q ||
          [v.title, v.slug, v.streamDate, v.game ?? '', v.channel].some((s) =>
            s.toLowerCase().includes(q),
          ),
      )
      .map((v) => ({
        key: v.slug,
        label: `${v.streamDate}  ${multiChannel ? `${v.channel}  ` : ''}${v.title}`,
        detail: chatLabel(v),
        dim: v.chatStatus !== 'ready',
        value: v,
      }))
  }, [vods.data, filter, multiChannel])

  return (
    <Frame
      hints={
        filtering
          ? 'type to filter · enter done · esc clear'
          : `↑↓ move · enter open · esc back · / filter${canWrite() ? ' · n import' : ''} · r reload`
      }
    >
      {filtering || filter ? (
        <box flexDirection="row" marginBottom={1}>
          <Text fg="gray">/ </Text>
          <TextInput
            value={filter}
            onChange={setFilter}
            focus={filtering && active}
            onSubmit={() => setFiltering(false)}
          />
        </box>
      ) : null}
      {vods.error ? <ErrorText>{vods.error}</ErrorText> : null}
      {vods.loading && !vods.data ? (
        <Loading label="Loading VODs" />
      ) : (
        <box flexDirection="row" gap={2} flexGrow={1}>
          <box flexGrow={1} flexShrink={1}>
            <SelectList
              key={filter}
              items={items}
              height={height}
              isActive={!filtering}
              onHighlight={setCursor}
              empty={filter ? 'No matches.' : 'No VODs yet.'}
              onSelect={(item) => push({ name: 'vod', slug: item.value.slug })}
            />
          </box>
          {width >= 110 && items[cursor] ? (
            <VodPreview vod={items[cursor].value} />
          ) : null}
        </box>
      )}
    </Frame>
  )
}

function VodPreview({ vod: v }: { vod: ApiVod }) {
  return (
    <box
      width={40}
      flexShrink={0}
      border={['left']}
      borderColor="#6c6c7a"
      paddingLeft={2}
    >
      <Text bold>{v.title}</Text>
      <box marginTop={1}>
        <Field label="Channel" value={v.channel} />
        <Field label="Date" value={v.streamDate} />
        <Field label="Length" value={formatDuration(v.durationS)} />
        {v.game ? <Field label="Game" value={v.game} /> : null}
        <Field label="Chat" value={chatLabel(v)} />
        <Field label="YouTube" value={`youtu.be/${v.youtubeId}`} />
        {v.sourceTwitchVodId ? (
          <Field label="Twitch" value={`videos/${v.sourceTwitchVodId}`} />
        ) : null}
      </box>
    </box>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Text truncate>
      <Text dim>{label.padEnd(9)}</Text>
      {value}
    </Text>
  )
}
