import { useTerminalDimensions } from '@opentui/react'
import type { ApiVod } from '@owotv/shared'
import { useMemo, useState } from 'react'
import { errorMessage } from '../../output'
import {
  ConfirmPopup,
  ErrorText,
  FilterBar,
  Frame,
  Loading,
  SelectList,
  Text,
  useBodyHeight,
  useListFilter,
  type ListItem,
} from '../components'
import { useApp, useClient, useKeys } from '../context'
import { useAsync, useToast } from '../hooks'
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
  const { push, pop, revision, changed, canWrite } = useApp()
  const client = useClient()
  const vods = useAsync(() => listAllVods(client), [client, revision])
  const [deleting, setDeleting] = useState<{
    vod: ApiVod
    busy?: boolean
    error?: string
  }>()
  const filter = useListFilter(!deleting)
  const toast = useToast()
  const [cursor, setCursor] = useState(0)
  const { width } = useTerminalDimensions()
  const height = useBodyHeight(filter.filtering || filter.filter ? 3 : 1)

  useKeys(
    (input, key) => {
      if (input === 'r') vods.reload()
      else if (input === 'n' && canWrite()) push({ name: 'import' })
      else if (key.escape && !filter.filter) pop()
    },
    { isActive: !filter.filtering && !deleting },
  )

  const multiChannel = new Set(vods.data?.map((v) => v.channel)).size > 1
  const items = useMemo<ListItem<ApiVod>[]>(() => {
    const q = filter.filter.trim().toLowerCase()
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
  }, [vods.data, filter.filter, multiChannel])

  const highlighted = items[cursor]?.value
  const canDeleteSelected = Boolean(
    highlighted && canWrite(highlighted.channel),
  )

  const overlay = deleting ? (
    <ConfirmPopup
      title="Delete VOD"
      confirmLabel="delete"
      destructive
      busy={deleting.busy}
      busyLabel="Deleting"
      error={deleting.error}
      message={`Delete “${deleting.vod.title}” and its chat? This can’t be undone.`}
      onYes={() => {
        setDeleting({ vod: deleting.vod, busy: true })
        client.deleteVod(deleting.vod.slug).then(
          () => {
            setDeleting(undefined)
            changed()
            toast.show('Deleted')
          },
          (err) => setDeleting({ vod: deleting.vod, error: errorMessage(err) }),
        )
      }}
      onNo={() => setDeleting(undefined)}
    />
  ) : null

  return (
    <Frame
      overlay={overlay}
      status={toast.message}
      hints={
        filter.filtering
          ? 'type to filter · enter done · esc clear'
          : `↑↓ move · enter open · esc back · / filter${canWrite() ? ' · n import' : ''}${canDeleteSelected ? ' · d delete' : ''} · r reload`
      }
    >
      <FilterBar
        value={filter.filter}
        onChange={filter.setFilter}
        active={filter.filtering}
        onDone={filter.done}
      />
      {vods.error ? <ErrorText>{vods.error}</ErrorText> : null}
      {vods.loading && !vods.data ? (
        <Loading label="Loading VODs" />
      ) : (
        <box flexDirection="row" gap={2} flexGrow={1}>
          <box flexGrow={1} flexShrink={1} minWidth={0}>
            <SelectList
              key={filter.filter}
              items={items}
              height={height}
              isActive={!filter.filtering && !deleting}
              onHighlight={setCursor}
              empty={filter.filter ? 'No matches.' : 'No VODs yet.'}
              onSelect={(item) => push({ name: 'vod', slug: item.value.slug })}
              onKey={(input, item) => {
                if (input === 'd' && canWrite(item.value.channel)) {
                  setDeleting({ vod: item.value })
                }
              }}
            />
          </box>
          {width >= 110 && highlighted ? (
            <VodPreview vod={highlighted} />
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
