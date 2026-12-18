import {
  channelFromTwitch,
  channelSyncFromTwitch,
  deleteChannelWithContent,
  listChannelContent,
} from '@owotv/core'
import {
  channelPlatforms,
  type ApiChannel,
  type ChannelInput,
  type ChannelLink,
  type UpdateChannelInput,
} from '@owotv/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '../../output'
import {
  ConfirmPopup,
  ErrorText,
  FieldPopup,
  FilterBar,
  Form,
  Frame,
  Loading,
  Popup,
  SelectList,
  TaskView,
  Text,
  useBodyHeight,
  useListFilter,
  type FormField,
  type ListItem,
} from '../components'
import { useApp, useClient, useKeys } from '../context'
import { useAsync, useTask, useToast } from '../hooks'

type DeleteChoice = 'delete' | 'move' | 'cancel'

type DeleteStep =
  | { name: 'idle' }
  | { name: 'check'; channel: ApiChannel; error?: string }
  | {
      name: 'choice'
      channel: ApiChannel
      vodCount: number
      showCount: number
    }
  | { name: 'move'; channel: ApiChannel }
  | {
      name: 'confirm'
      channel: ApiChannel
      vodCount: number
      showCount: number
    }
  | { name: 'task'; channel: ApiChannel }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Shared channel deletion flow rendered as centered popups. */
function useChannelDelete(onDeleted: () => void) {
  const client = useClient()
  const { changed } = useApp()
  const task = useTask()
  const [step, setStep] = useState<DeleteStep>({ name: 'idle' })
  const request = useRef(0)

  useEffect(
    () => () => {
      request.current++
    },
    [],
  )

  const active = step.name !== 'idle'
  const close = () => {
    request.current++
    task.reset()
    setStep({ name: 'idle' })
  }

  useKeys(
    (_, key) => {
      if (key.escape) close()
    },
    { isActive: step.name === 'check' || step.name === 'choice' },
  )
  useKeys(
    (_, key) => {
      if (task.status === 'running') {
        if (key.escape) task.cancel()
      } else if (key.escape || key.return) {
        const done = task.status === 'done'
        close()
        if (done) onDeleted()
      }
    },
    { isActive: step.name === 'task' },
  )

  const start = (channel: ApiChannel) => {
    const id = ++request.current
    setStep({ name: 'check', channel })
    listChannelContent(client, channel.slug).then(
      ({ vods, shows }) => {
        if (request.current !== id) return
        setStep(
          vods.length || shows.length
            ? {
                name: 'choice',
                channel,
                vodCount: vods.length,
                showCount: shows.length,
              }
            : { name: 'confirm', channel, vodCount: 0, showCount: 0 },
        )
      },
      (err) => {
        if (request.current !== id) return
        setStep({ name: 'check', channel, error: errorMessage(err) })
      },
    )
  }

  const runDelete = (channel: ApiChannel, moveTo?: string) => {
    setStep({ name: 'task', channel })
    void task.run(async (onEvent, signal) => {
      if (moveTo) {
        onEvent({ type: 'step', message: `Moving content to ${moveTo}` })
        await client.deleteChannel(channel.slug, { moveTo })
      } else {
        await deleteChannelWithContent(client, channel.slug, {
          onEvent,
          signal,
        })
      }
      onEvent({ type: 'step', message: `Deleted ${channel.displayName}` })
      changed()
    })
  }

  const overlay =
    step.name === 'check' ? (
      <Popup title="Delete channel" width={54} hints="esc cancel">
        {step.error ? (
          <ErrorText>{step.error}</ErrorText>
        ) : (
          <Loading label="Checking what the channel has" />
        )}
      </Popup>
    ) : step.name === 'choice' ? (
      <Popup
        title="Delete channel"
        width={62}
        borderColor="red"
        hints="esc cancel"
      >
        <Text>
          {step.channel.displayName} has {plural(step.vodCount, 'VOD')} and{' '}
          {plural(step.showCount, 'show')}. What should happen to them?
        </Text>
        <box marginTop={1}>
          <SelectList<DeleteChoice>
            items={[
              {
                key: 'delete',
                label: 'Delete them too',
                detail: 'VODs, their chat, and shows',
                value: 'delete',
              },
              {
                key: 'move',
                label: 'Move them to another channel',
                value: 'move',
              },
              { key: 'cancel', label: 'Cancel', value: 'cancel' },
            ]}
            height={3}
            onSelect={({ value }) => {
              const { channel, vodCount, showCount } = step
              if (value === 'delete') {
                setStep({ name: 'confirm', channel, vodCount, showCount })
              } else if (value === 'move') setStep({ name: 'move', channel })
              else close()
            }}
          />
        </box>
      </Popup>
    ) : step.name === 'move' ? (
      <ChannelPickerPopup
        current={step.channel.slug}
        onCancel={close}
        onPick={(target) => runDelete(step.channel, target)}
      />
    ) : step.name === 'confirm' ? (
      <ConfirmPopup
        title="Delete channel"
        confirmLabel="delete"
        destructive
        message={
          step.vodCount || step.showCount
            ? `Delete ${step.channel.displayName} with ${plural(step.vodCount, 'VOD')} and ${plural(step.showCount, 'show')}? This can’t be undone.`
            : `Delete ${step.channel.displayName}?`
        }
        detail="API tokens limited to this channel are deleted with it."
        onYes={() => runDelete(step.channel)}
        onNo={close}
      />
    ) : step.name === 'task' ? (
      <Popup
        title={`Deleting ${step.channel.displayName}`}
        width={62}
        borderColor={task.status === 'error' ? 'red' : undefined}
        hints={task.status === 'running' ? 'esc stop' : 'enter continue'}
      >
        <TaskView task={task} />
      </Popup>
    ) : null

  return { active, start, overlay }
}

type Mode =
  | { name: 'list' }
  | { name: 'add'; login: string; error?: string; busy?: boolean }
  | { name: 'confirm'; input: ChannelInput; error?: string; busy?: boolean }

export function Channels() {
  const client = useClient()
  const { pop, push, revision, changed, me } = useApp()
  const channels = useAsync(() => client.listChannels(), [client, revision])
  const [mode, setMode] = useState<Mode>({ name: 'list' })
  const [cursor, setCursor] = useState(0)
  const toast = useToast()
  const del = useChannelDelete(() => toast.show('Deleted'))
  const filter = useListFilter(mode.name === 'list' && !del.active)
  const height = useBodyHeight(filter.filtering || filter.filter ? 3 : 1)
  const canAdd = me?.role === 'admin' && !me.channel

  useKeys(
    (input, key) => {
      if (key.escape && !filter.filter) pop()
      else if (input === 'n' && canAdd) setMode({ name: 'add', login: '' })
      else if (input === 'r') channels.reload()
    },
    { isActive: mode.name === 'list' && !filter.filtering && !del.active },
  )

  const lookup = (login: string) => {
    if (mode.name !== 'add') return
    setMode({ ...mode, busy: true, error: undefined })
    channelFromTwitch(login).then(
      (input) => setMode({ name: 'confirm', input }),
      (err) => setMode({ name: 'add', login, error: errorMessage(err) }),
    )
  }

  const create = (input: ChannelInput) => {
    setMode({ name: 'confirm', input, busy: true })
    client.createChannel(input).then(
      () => {
        changed()
        setMode({ name: 'list' })
        toast.show('Added')
      },
      (err) => setMode({ name: 'confirm', input, error: errorMessage(err) }),
    )
  }

  const items = useMemo<ListItem<ApiChannel>[]>(() => {
    const q = filter.filter.trim().toLowerCase()
    return (channels.data ?? [])
      .filter(
        (c) =>
          !q ||
          [c.displayName, c.slug, c.twitchId ?? ''].some((v) =>
            v.toLowerCase().includes(q),
          ),
      )
      .map((c) => ({
        key: c.slug,
        label: c.displayName,
        detail: [c.slug, c.twitchId && `twitch ${c.twitchId}`]
          .filter(Boolean)
          .join(' · '),
        value: c,
      }))
  }, [channels.data, filter.filter])

  const canDeleteSelected = Boolean(canAdd && items[cursor])

  const overlay =
    del.overlay ??
    (mode.name === 'add' ? (
      <Popup
        title="Add channel"
        width={56}
        hints={mode.busy ? undefined : 'enter look up · esc cancel'}
      >
        <Form
          fields={[
            {
              key: 'login',
              label: 'Twitch login',
              placeholder: 'username',
            },
          ]}
          values={{ login: mode.login }}
          isActive={!mode.busy}
          onChange={({ login }) => setMode({ name: 'add', login: login ?? '' })}
          onSubmit={() => lookup(mode.login)}
          onCancel={() => setMode({ name: 'list' })}
        />
        {mode.busy ? (
          <box marginTop={1}>
            <Loading label="Looking up on Twitch" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : mode.name === 'confirm' ? (
      <ConfirmPopup
        title="Add channel"
        confirmLabel="add"
        enterConfirms
        busy={mode.busy}
        busyLabel="Adding"
        error={mode.error}
        message={
          <Text>
            Add <Text bold>{mode.input.displayName}</Text>{' '}
            <Text dim>
              ({mode.input.slug}, Twitch id {mode.input.twitchId})
            </Text>
            ?
          </Text>
        }
        onYes={() => create(mode.input)}
        onNo={() => setMode({ name: 'add', login: mode.input.slug })}
      />
    ) : null)

  return (
    <Frame
      overlay={overlay}
      status={toast.message}
      hints={
        filter.filtering
          ? 'type to filter · enter done · esc clear'
          : `↑↓ move · enter open · esc back · / filter${canAdd ? ' · n add' : ''}${canDeleteSelected ? ' · d delete' : ''} · r reload`
      }
    >
      <FilterBar
        value={filter.filter}
        onChange={filter.setFilter}
        active={filter.filtering}
        onDone={filter.done}
      />
      {channels.error ? <ErrorText>{channels.error}</ErrorText> : null}
      {channels.loading && !channels.data ? <Loading /> : null}

      {channels.data ? (
        <SelectList
          key={filter.filter}
          items={items}
          height={height}
          isActive={mode.name === 'list' && !filter.filtering && !del.active}
          onHighlight={setCursor}
          empty={filter.filter ? 'No matches.' : 'No channels yet.'}
          onSelect={({ value }) => push({ name: 'channel', slug: value.slug })}
          onKey={(input, { value }) => {
            if (input === 'd' && canAdd) del.start(value)
          }}
        />
      ) : null}
    </Frame>
  )
}

type FieldKey =
  | 'displayName'
  | 'slug'
  | 'description'
  | 'avatarUrl'
  | 'bannerUrl'
  | 'twitchId'

const fieldLabels: Record<FieldKey, Omit<FormField, 'key'>> = {
  displayName: { label: 'Name' },
  slug: { label: 'Slug', placeholder: 'new twitch login' },
  description: { label: 'Description', wrap: true },
  avatarUrl: { label: 'Avatar', placeholder: 'https://… (empty to clear)' },
  bannerUrl: { label: 'Banner', placeholder: 'https://… (empty to clear)' },
  twitchId: { label: 'Twitch id', placeholder: 'empty to clear' },
}

const nullable = new Set<FieldKey>(['avatarUrl', 'bannerUrl', 'twitchId'])

const platformLabels: Record<(typeof channelPlatforms)[number], string> = {
  twitch: 'Twitch',
  youtube: 'YouTube',
  x: 'X',
  bluesky: 'Bluesky',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  threads: 'Threads',
  discord: 'Discord',
  website: 'Website',
}

type DetailMode =
  | { name: 'menu' }
  | {
      name: 'field'
      key: FieldKey
      value: string
      error?: string
      busy?: boolean
    }
  | {
      name: 'links'
      values: Record<string, string>
      error?: string
      busy?: boolean
    }
  | { name: 'sync'; patch?: UpdateChannelInput; error?: string; busy?: boolean }

type DetailAction =
  | { type: 'field'; key: FieldKey }
  | { type: 'links' }
  | { type: 'sync' }
  | { type: 'delete' }

export function Channel({ slug }: { slug: string }) {
  const client = useClient()
  const { pop, replace, revision, changed, canManage, config, me } = useApp()
  const channel = useAsync(
    () => client.getChannel(slug),
    [client, slug, revision],
    [client, slug],
  )
  const [mode, setMode] = useState<DetailMode>({ name: 'menu' })
  const toast = useToast()
  const del = useChannelDelete(pop)
  const height = useBodyHeight(9)

  useKeys(
    (_, key) => {
      if (key.escape) pop()
    },
    { isActive: mode.name === 'menu' && !del.active },
  )

  const save = async (input: UpdateChannelInput) => {
    const updated = await client.updateChannel(slug, input)
    changed()
    setMode({ name: 'menu' })
    toast.show('Saved')
    if (updated.slug !== slug) replace({ name: 'channel', slug: updated.slug })
  }

  useKeys(
    (input, key) => {
      if (mode.name !== 'sync' || mode.busy) return
      const empty = !mode.patch || !Object.keys(mode.patch).length
      if (key.escape || input === 'n' || empty) {
        setMode({ name: 'menu' })
      } else if (key.return || input === 'y') {
        const patch = mode.patch!
        setMode({ ...mode, busy: true, error: undefined })
        save(patch).catch((err) =>
          setMode({ name: 'sync', patch, error: errorMessage(err) }),
        )
      }
    },
    { isActive: mode.name === 'sync' },
  )

  const c = channel.data
  if (!c) {
    return (
      <Frame title={slug} hints="esc back">
        {channel.error ? <ErrorText>{channel.error}</ErrorText> : <Loading />}
      </Frame>
    )
  }

  const manageable = canManage(c.slug)
  // Like creating channels, deleting needs an admin not limited to a channel.
  const canDelete = me?.role === 'admin' && !me.channel
  const actions: ListItem<DetailAction>[] = manageable
    ? [
        ...(Object.keys(fieldLabels) as FieldKey[]).map((key) => ({
          key,
          label: `Edit ${fieldLabels[key].label.toLowerCase()}`,
          value: { type: 'field', key } as DetailAction,
        })),
        { key: 'links', label: 'Edit social links', value: { type: 'links' } },
        {
          key: 'sync',
          label: 'Sync name, slug and avatar from Twitch',
          value: { type: 'sync' },
        },
        ...(canDelete
          ? [
              {
                key: 'delete',
                label: 'Delete channel',
                value: { type: 'delete' } as DetailAction,
              },
            ]
          : []),
      ]
    : []

  const onAction = ({ value: a }: ListItem<DetailAction>) => {
    if (a.type === 'field') {
      setMode({ name: 'field', key: a.key, value: c[a.key] ?? '' })
    } else if (a.type === 'links') {
      setMode({
        name: 'links',
        values: Object.fromEntries(c.links.map((l) => [l.platform, l.url])),
      })
    } else if (a.type === 'delete') {
      del.start(c)
    } else {
      setMode({ name: 'sync', busy: true })
      channelSyncFromTwitch(c).then(
        (patch) => setMode({ name: 'sync', patch }),
        (err) => setMode({ name: 'sync', error: errorMessage(err) }),
      )
    }
  }

  const saveField = (key: FieldKey, value: string) => {
    const v = value.trim()
    setMode({ name: 'field', key, value, busy: true })
    save({ [key]: nullable.has(key) && !v ? null : v }).catch((err) =>
      setMode({ name: 'field', key, value, error: errorMessage(err) }),
    )
  }

  const saveLinks = (values: Record<string, string>) => {
    const links: ChannelLink[] = channelPlatforms.flatMap((platform) => {
      const url = values[platform]?.trim()
      return url ? [{ platform, url }] : []
    })
    setMode({ name: 'links', values, busy: true })
    save({ links }).catch((err) =>
      setMode({ name: 'links', values, error: errorMessage(err) }),
    )
  }

  const site = config.url?.replace(/\/+$/, '')
  const syncChanges =
    mode.name === 'sync' && mode.patch ? Object.entries(mode.patch) : []

  const overlay =
    del.overlay ??
    (mode.name === 'field' ? (
      <FieldPopup
        title={`Edit ${fieldLabels[mode.key].label.toLowerCase()}`}
        field={{ key: 'value', ...fieldLabels[mode.key] }}
        value={mode.value}
        onChange={(value) => setMode({ ...mode, value })}
        tip={
          mode.key === 'slug'
            ? 'The old slug will keep redirecting here.'
            : undefined
        }
        busy={mode.busy}
        error={mode.error}
        onSubmit={() => saveField(mode.key, mode.value)}
        onCancel={() => setMode({ name: 'menu' })}
      />
    ) : mode.name === 'links' ? (
      <Popup
        title="Social links"
        width={68}
        hints={
          mode.busy ? undefined : 'tab field · enter next/save · esc cancel'
        }
      >
        <Form
          fields={channelPlatforms.map((p) => ({
            key: p,
            label: platformLabels[p],
            placeholder: 'https://…',
          }))}
          values={mode.values}
          onChange={(values) => setMode({ ...mode, values })}
          isActive={!mode.busy}
          onSubmit={() => saveLinks(mode.values)}
          onCancel={() => setMode({ name: 'menu' })}
        />
        {mode.busy ? (
          <box marginTop={1}>
            <Loading label="Saving" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : mode.name === 'sync' ? (
      <Popup
        title="Sync from Twitch"
        width={64}
        hints={
          mode.busy
            ? undefined
            : syncChanges.length
              ? 'enter apply · esc cancel'
              : 'enter close'
        }
      >
        {mode.busy && !mode.patch ? (
          <Loading label="Looking up on Twitch" />
        ) : null}
        {mode.patch && !syncChanges.length ? (
          <Text>Already matches Twitch.</Text>
        ) : null}
        {syncChanges.length ? (
          <box>
            <Text>Apply these changes from Twitch?</Text>
            <box marginTop={1}>
              {syncChanges.map(([key, value]) => (
                <Text key={key}>
                  <Text dim>{key.padEnd(12)}</Text>
                  {String(c[key as keyof ApiChannel] ?? '—')} →{' '}
                  <Text bold>{String(value)}</Text>
                </Text>
              ))}
            </box>
          </box>
        ) : null}
        {mode.busy && mode.patch ? (
          <box marginTop={1}>
            <Loading label="Saving" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : null)

  return (
    <Frame
      title={c.displayName}
      overlay={overlay}
      status={toast.message}
      hints={manageable ? '↑↓ move · enter select · esc back' : 'esc back'}
    >
      <box marginBottom={1}>
        <Text dim>
          {[c.slug, c.twitchId && `twitch ${c.twitchId}`]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {c.description ? <Text truncate>{c.description}</Text> : null}
        <box marginTop={1}>
          <Text>
            <Text dim>Page </Text>
            {site}/channels/{c.slug}
          </Text>
          {c.links.map((l) => (
            <Text key={l.platform}>
              <Text dim>{platformLabels[l.platform].padEnd(8)}</Text>
              {l.url}
            </Text>
          ))}
        </box>
      </box>

      {manageable ? (
        <SelectList
          items={actions}
          height={height}
          isActive={mode.name === 'menu' && !del.active}
          onSelect={onAction}
        />
      ) : (
        <Text dim>Editing a channel needs an admin token for it.</Text>
      )}
    </Frame>
  )
}

/**
 * Picks a channel other than `current` in a popup, for moving a VOD or show.
 * Moving needs a token that can reach both channels.
 */
export function ChannelPickerPopup({
  current,
  onPick,
  onCancel,
  busy,
  error,
}: {
  current: string
  onPick: (slug: string) => void
  onCancel: () => void
  busy?: boolean
  error?: string
}) {
  const client = useClient()
  const channels = useAsync(() => client.listChannels(), [client])
  const height = Math.min(10, useBodyHeight(6))

  useKeys(
    (_, key) => {
      if (key.escape) onCancel()
    },
    { isActive: !busy },
  )

  const items: ListItem<string>[] = (channels.data ?? [])
    .filter((c) => c.slug !== current)
    .map((c) => ({
      key: c.slug,
      label: c.displayName,
      detail: c.slug,
      value: c.slug,
    }))

  return (
    <Popup
      title="Move to channel"
      width={56}
      hints={busy ? undefined : 'esc cancel'}
    >
      {channels.error ? <ErrorText>{channels.error}</ErrorText> : null}
      {channels.loading && !channels.data ? <Loading /> : null}
      {channels.data ? (
        <SelectList
          items={items}
          height={height}
          isActive={!busy}
          empty="There are no other channels."
          onSelect={({ value }) => onPick(value)}
        />
      ) : null}
      {busy ? (
        <box marginTop={1}>
          <Loading label="Moving" />
        </box>
      ) : null}
      {error ? (
        <box marginTop={1}>
          <ErrorText>{error}</ErrorText>
        </box>
      ) : null}
    </Popup>
  )
}
