import { fetchYouTubeVideo, parseDuration } from '@owotv/core'
import type {
  ApiShow,
  ApiShowSummary,
  UpdateEpisodeInput,
  UpdateShowInput,
} from '@owotv/shared'
import { useMemo, useRef, useState } from 'react'
import { formatLength, youtubeIdFrom } from '../../commands/show'
import { errorMessage } from '../../output'
import {
  ConfirmPopup,
  ErrorText,
  FieldPopup,
  FilterBar,
  Form,
  formHints,
  Frame,
  Loading,
  Popup,
  SelectList,
  Text,
  useBodyHeight,
  useListFilter,
  type FormField,
  type ListItem,
} from '../components'
import { useApp, useClient, useKeys } from '../context'
import { useAsync, useToast } from '../hooks'
import { ChannelPickerPopup } from './channels'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Text truncate>
      <Text dim>{label.padEnd(9)}</Text>
      {value}
    </Text>
  )
}

/** A one-field popup form with saving and error states. */
function FieldEditorPopup({
  title,
  field,
  initial,
  tip,
  onSave,
  onDone,
  onSaved,
}: {
  title: string
  field: FormField
  initial: string
  tip?: string
  onSave: (value: string) => Promise<unknown>
  onDone: () => void
  onSaved?: () => void
}) {
  const [value, setValue] = useState(initial)
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  return (
    <FieldPopup
      title={title}
      field={field}
      value={value}
      onChange={setValue}
      tip={tip}
      busy={state.busy}
      error={state.error}
      onSubmit={() => {
        setState({ busy: true })
        onSave(value).then(
          () => {
            onDone()
            onSaved?.()
          },
          (err) => setState({ error: errorMessage(err) }),
        )
      }}
      onCancel={onDone}
    />
  )
}

const REORDER_HINT = 'K/J reorder'

// Show list

type ShowsMode =
  | { name: 'list' }
  | { name: 'pickChannel' }
  | {
      name: 'add'
      channel: string
      values: Record<string, string>
      busy?: boolean
      error?: string
    }
  | { name: 'delete'; show: ApiShowSummary; busy?: boolean; error?: string }

const NEW_SHOW_FIELDS: FormField[] = [
  { key: 'name', label: 'Name' },
  {
    key: 'slug',
    label: 'Slug',
    placeholder: 'optional, made from the name',
  },
  {
    key: 'description',
    label: 'Description',
    placeholder: 'optional',
    wrap: true,
  },
]

export function Shows() {
  const client = useClient()
  const { push, pop, revision, changed, canWrite, me } = useApp()
  const shows = useAsync(() => client.listShows(), [client, revision])
  const channels = useAsync(() => client.listChannels(), [client, revision])
  const [mode, setMode] = useState<ShowsMode>({ name: 'list' })
  const [cursor, setCursor] = useState(0)
  const [formFocus, setFormFocus] = useState(0)
  const filter = useListFilter(mode.name === 'list')
  const toast = useToast()
  const height = useBodyHeight(filter.filtering || filter.filter ? 3 : 1)

  useKeys(
    (input, key) => {
      if (key.escape && !filter.filter) pop()
      else if (input === 'r') {
        shows.reload()
        channels.reload()
      } else if (input === 'n' && canWrite()) startAdd()
    },
    { isActive: mode.name === 'list' && !filter.filtering },
  )
  useKeys(
    (_, key) => {
      if (key.escape) setMode({ name: 'list' })
    },
    { isActive: mode.name === 'pickChannel' },
  )

  const startAdd = () => {
    const only =
      me?.channel ??
      (channels.data?.length === 1 ? channels.data[0]!.slug : undefined)
    setFormFocus(0)
    if (only) setMode({ name: 'add', channel: only, values: {} })
    else setMode({ name: 'pickChannel' })
  }

  const add = (channel: string, values: Record<string, string>) => {
    setMode({ name: 'add', channel, values, busy: true })
    client
      .createShow({
        channel,
        name: values.name?.trim() ?? '',
        slug: values.slug?.trim() || undefined,
        description: values.description?.trim() || undefined,
      })
      .then(
        (show) => {
          changed()
          setMode({ name: 'list' })
          push({ name: 'show', slug: show.slug })
        },
        (err) =>
          setMode({ name: 'add', channel, values, error: errorMessage(err) }),
      )
  }

  const multiChannel = (channels.data?.length ?? 0) > 1
  const items = useMemo<ListItem<ApiShowSummary>[]>(() => {
    const q = filter.filter.trim().toLowerCase()
    return (shows.data ?? [])
      .filter(
        (s) =>
          !q ||
          [s.name, s.slug, s.channel].some((v) => v.toLowerCase().includes(q)),
      )
      .map((s) => ({
        key: s.slug,
        label: s.name,
        detail: [
          multiChannel && s.channel,
          plural(s.seasonCount, 'season'),
          plural(s.episodeCount, 'episode'),
        ]
          .filter(Boolean)
          .join(' · '),
        value: s,
      }))
  }, [shows.data, filter.filter, multiChannel])

  const highlighted = items[cursor]?.value
  const canDeleteSelected = Boolean(
    highlighted && canWrite(highlighted.channel),
  )

  const overlay =
    mode.name === 'pickChannel' ? (
      <Popup title="Choose channel" width={56} hints="esc cancel">
        <SelectList
          items={(channels.data ?? []).map((c) => ({
            key: c.slug,
            label: c.displayName,
            detail: c.slug,
            value: c.slug,
          }))}
          height={Math.min(10, height)}
          onSelect={({ value }) => {
            setFormFocus(0)
            setMode({ name: 'add', channel: value, values: {} })
          }}
        />
      </Popup>
    ) : mode.name === 'delete' ? (
      <ConfirmPopup
        title="Delete show"
        confirmLabel="delete"
        destructive
        busy={mode.busy}
        busyLabel="Deleting"
        error={mode.error}
        message={`Delete “${mode.show.name}” with ${plural(mode.show.seasonCount, 'season')} and ${plural(mode.show.episodeCount, 'episode')}?`}
        onYes={() => {
          setMode({ ...mode, busy: true, error: undefined })
          client.deleteShow(mode.show.slug).then(
            () => {
              setMode({ name: 'list' })
              changed()
              toast.show('Deleted')
            },
            (err) =>
              setMode({
                name: 'delete',
                show: mode.show,
                error: errorMessage(err),
              }),
          )
        }}
        onNo={() => setMode({ name: 'list' })}
      />
    ) : null

  return (
    <Frame
      overlay={overlay}
      status={toast.message}
      hints={
        mode.name === 'add'
          ? formHints(NEW_SHOW_FIELDS, formFocus)
          : filter.filtering
            ? 'type to filter · enter done · esc clear'
            : `↑↓ move · enter open · esc back · / filter${canWrite() ? ' · n new show' : ''}${canDeleteSelected ? ' · d delete' : ''} · r reload`
      }
    >
      {mode.name !== 'add' ? (
        <FilterBar
          value={filter.filter}
          onChange={filter.setFilter}
          active={filter.filtering}
          onDone={filter.done}
        />
      ) : null}
      {shows.error ? <ErrorText>{shows.error}</ErrorText> : null}
      {shows.loading && !shows.data ? <Loading /> : null}

      {mode.name !== 'add' && shows.data ? (
        <SelectList
          key={filter.filter}
          items={items}
          height={height}
          isActive={mode.name === 'list' && !filter.filtering}
          onHighlight={setCursor}
          empty={filter.filter ? 'No matches.' : 'No shows yet.'}
          onSelect={({ value }) => push({ name: 'show', slug: value.slug })}
          onKey={(input, { value }) => {
            if (input === 'd' && canWrite(value.channel)) {
              setMode({ name: 'delete', show: value })
            }
          }}
        />
      ) : null}

      {mode.name === 'add' ? (
        <box>
          <Text dim>New show on {mode.channel}</Text>
          <box marginTop={1}>
            <Form
              fields={NEW_SHOW_FIELDS}
              values={mode.values}
              isActive={!mode.busy}
              onChange={(values) => setMode({ ...mode, values })}
              onFocusChange={setFormFocus}
              onSubmit={() => add(mode.channel, mode.values)}
              onCancel={() => setMode({ name: 'list' })}
            />
          </box>
          {mode.busy ? <Loading label="Creating" /> : null}
          {mode.error ? <ErrorText>{mode.error}</ErrorText> : null}
        </box>
      ) : null}
    </Frame>
  )
}

// One show

type ShowField = 'name' | 'slug' | 'description' | 'coverUrl' | 'logoUrl'

const showFields: Record<ShowField, FormField> = {
  name: { key: 'name', label: 'Name' },
  slug: { key: 'slug', label: 'Slug' },
  description: { key: 'description', label: 'Description', wrap: true },
  coverUrl: {
    key: 'coverUrl',
    label: 'Cover',
    placeholder: 'https://… 16:9 image (empty to clear)',
  },
  logoUrl: {
    key: 'logoUrl',
    label: 'Logo',
    placeholder: 'https://… transparent image (empty to clear)',
  },
}

type ShowAction =
  | { type: 'season'; slug: string; index: number }
  | { type: 'addSeason' }
  | { type: 'sep' }
  | { type: 'field'; key: ShowField }
  | { type: 'move' }
  | { type: 'delete' }

type ShowMode =
  | { name: 'menu'; error?: string }
  | { name: 'field'; key: ShowField }
  | { name: 'addSeason' }
  | { name: 'move'; busy?: boolean; error?: string }
  | { name: 'delete'; busy?: boolean; error?: string }

export function Show({ slug }: { slug: string }) {
  const client = useClient()
  const { push, pop, replace, revision, changed, canWrite, me, config } =
    useApp()
  const show = useAsync(
    () => client.getShow(slug),
    [client, slug, revision],
    [client, slug],
  )
  const [mode, setMode] = useState<ShowMode>({ name: 'menu' })
  const [cursor, setCursor] = useState(0)
  const [listKey, setListKey] = useState(0)
  const inflight = useRef(false)
  const toast = useToast()
  const height = useBodyHeight(6)

  const s = show.data
  const writable = s ? canWrite(s.channel) : false

  const moveSeason = (index: number, by: number) => {
    if (!s || !writable) return
    const season = s.seasons[index]
    const to = index + by
    if (!season || to < 0 || to >= s.seasons.length) return
    if (inflight.current) return
    inflight.current = true
    client.updateSeason(s.slug, season.slug, { position: to }).then(
      () => {
        inflight.current = false
        setCursor(to)
        setListKey((k) => k + 1)
        changed()
        toast.show('Saved')
      },
      (err) => {
        inflight.current = false
        setMode({ name: 'menu', error: errorMessage(err) })
      },
    )
  }

  useKeys(
    (input, key) => {
      if (key.escape) pop()
      else if (input === 'a' && writable) setMode({ name: 'addSeason' })
      else if (key.shift && key.upArrow) moveSeason(cursor, -1)
      else if (key.shift && key.downArrow) moveSeason(cursor, 1)
    },
    { isActive: mode.name === 'menu' },
  )

  if (!s) {
    return (
      <Frame title={slug} hints="esc back">
        {show.error ? <ErrorText>{show.error}</ErrorText> : <Loading />}
      </Frame>
    )
  }

  const save = async (input: UpdateShowInput) => {
    const updated = await client.updateShow(slug, input)
    changed()
    if (updated.slug !== slug) replace({ name: 'show', slug: updated.slug })
    return updated
  }

  const items: ListItem<ShowAction>[] = [
    ...s.seasons.map((season, index) => ({
      key: `season:${season.slug}`,
      label: season.title,
      detail: plural(season.episodes.length, 'episode'),
      value: { type: 'season', slug: season.slug, index } as ShowAction,
    })),
    ...(writable
      ? ([
          {
            key: 'addSeason',
            label: '+ Add a season',
            value: { type: 'addSeason' },
          },
          {
            key: 'sep:show',
            label: 'Show',
            value: { type: 'sep' },
            separator: true,
          },
          ...(Object.keys(showFields) as ShowField[]).map((key) => ({
            key,
            label: `Edit ${showFields[key].label.toLowerCase()}`,
            value: { type: 'field', key },
            dim: true,
          })),
          ...(!me?.channel
            ? [
                {
                  key: 'move',
                  label: 'Move to another channel',
                  value: { type: 'move' },
                  dim: true,
                },
              ]
            : []),
          {
            key: 'delete',
            label: 'Delete show',
            value: { type: 'delete' },
            dim: true,
          },
        ] as ListItem<ShowAction>[])
      : []),
  ]

  const onAction = ({ value: a }: ListItem<ShowAction>) => {
    if (a.type === 'season') {
      push({ name: 'season', show: s.slug, season: a.slug })
    } else if (a.type === 'addSeason') setMode({ name: 'addSeason' })
    else if (a.type === 'field') setMode({ name: 'field', key: a.key })
    else if (a.type === 'move') setMode({ name: 'move' })
    else if (a.type === 'delete') setMode({ name: 'delete' })
  }

  const reorder = (input: string, { value: a }: ListItem<ShowAction>) => {
    if (a.type !== 'season' || !writable) return
    if (input === 'K' || input === '[') moveSeason(a.index, -1)
    else if (input === 'J' || input === ']') moveSeason(a.index, 1)
  }

  const site = config.url?.replace(/\/+$/, '')

  const overlay =
    mode.name === 'field' ? (
      <FieldEditorPopup
        title={`Edit ${showFields[mode.key].label.toLowerCase()}`}
        field={showFields[mode.key]}
        initial={s[mode.key] ?? ''}
        tip={
          mode.key === 'slug'
            ? 'Changing the slug changes the show’s page URL.'
            : undefined
        }
        onSave={(value) => {
          const v = value.trim()
          const nullable = mode.key === 'coverUrl' || mode.key === 'logoUrl'
          return save({ [mode.key]: nullable && !v ? null : v })
        }}
        onDone={() => setMode({ name: 'menu' })}
        onSaved={() => toast.show('Saved')}
      />
    ) : mode.name === 'addSeason' ? (
      <FieldEditorPopup
        title="Add season"
        field={{ key: 'title', label: 'Title', placeholder: 'Season 1' }}
        initial={`Season ${s.seasons.length + 1}`}
        onSave={async (title) => {
          await client.createSeason(s.slug, { title: title.trim() })
          changed()
        }}
        onDone={() => setMode({ name: 'menu' })}
        onSaved={() => toast.show('Added')}
      />
    ) : mode.name === 'move' ? (
      <ChannelPickerPopup
        current={s.channel}
        busy={mode.busy}
        error={mode.error}
        onCancel={() => setMode({ name: 'menu' })}
        onPick={(channel) => {
          setMode({ name: 'move', busy: true })
          save({ channel }).then(
            () => {
              setMode({ name: 'menu' })
              toast.show('Moved')
            },
            (err) => setMode({ name: 'move', error: errorMessage(err) }),
          )
        }}
      />
    ) : mode.name === 'delete' ? (
      <ConfirmPopup
        title="Delete show"
        confirmLabel="delete"
        destructive
        busy={mode.busy}
        busyLabel="Deleting"
        error={mode.error}
        message={`Delete “${s.name}” with ${plural(s.seasonCount, 'season')} and ${plural(s.episodeCount, 'episode')}?`}
        onYes={() => {
          if (inflight.current) return
          inflight.current = true
          setMode({ name: 'delete', busy: true })
          client.deleteShow(s.slug).then(
            () => {
              changed()
              pop()
            },
            (err) => {
              inflight.current = false
              setMode({ name: 'delete', error: errorMessage(err) })
            },
          )
        }}
        onNo={() => setMode({ name: 'menu' })}
      />
    ) : null

  return (
    <Frame
      title={s.name}
      overlay={overlay}
      status={toast.message}
      hints={`↑↓ move · enter select · esc back${writable ? ' · a add' : ''}${writable && s.seasons.length > 1 ? ` · ${REORDER_HINT}` : ''}`}
    >
      <box marginBottom={1}>
        <Text dim>
          {[
            s.slug,
            s.channel,
            plural(s.seasonCount, 'season'),
            plural(s.episodeCount, 'episode'),
          ].join(' · ')}
        </Text>
        {s.description ? <Text truncate>{s.description}</Text> : null}
        <Row label="Page" value={`${site}/shows/${s.slug}`} />
        <Row label="Cover" value={s.coverUrl ?? 'none'} />
        <Row label="Logo" value={s.logoUrl ?? 'none'} />
      </box>

      <SelectList
        key={listKey}
        items={items}
        height={height}
        initialIndex={cursor}
        onHighlight={setCursor}
        isActive={mode.name === 'menu'}
        empty="No seasons yet."
        onSelect={onAction}
        onKey={reorder}
      />
      {mode.name === 'menu' && mode.error ? (
        <ErrorText>{mode.error}</ErrorText>
      ) : null}
    </Frame>
  )
}

// One season

type SeasonAction =
  | { type: 'episode'; slug: string; index: number }
  | { type: 'add' }
  | { type: 'sep' }
  | { type: 'rename' }
  | { type: 'delete' }

type EpisodeDraft = Record<'title' | 'date' | 'length', string>

const EPISODE_DETAIL_FIELDS: FormField[] = [
  { key: 'title', label: 'Title', wrap: true },
  { key: 'date', label: 'Aired', placeholder: 'YYYY-MM-DD' },
  { key: 'length', label: 'Length', placeholder: 'H:MM:SS' },
]

type SeasonMode =
  | { name: 'menu'; error?: string }
  | { name: 'url'; url: string; busy?: boolean; error?: string }
  | {
      name: 'details'
      youtubeId: string
      values: EpisodeDraft
      busy?: boolean
      error?: string
    }
  | { name: 'rename' }
  | { name: 'delete'; busy?: boolean; error?: string }

export function Season({ show, season }: { show: string; season: string }) {
  const client = useClient()
  const { push, pop, revision, changed, canWrite } = useApp()
  const data = useAsync(
    () => client.getShow(show),
    [client, show, revision],
    [client, show],
  )
  const [mode, setMode] = useState<SeasonMode>({ name: 'menu' })
  const [cursor, setCursor] = useState(0)
  const [listKey, setListKey] = useState(0)
  const [formFocus, setFormFocus] = useState(0)
  const inflight = useRef(false)
  const toast = useToast()
  const height = useBodyHeight(4)

  const s = data.data
  const current = s?.seasons.find((x) => x.slug === season)
  const writable = s ? canWrite(s.channel) : false

  const moveEpisode = (index: number, by: number) => {
    if (!current || !writable) return
    const ep = current.episodes[index]
    const to = index + by
    if (!ep || to < 0 || to >= current.episodes.length) return
    if (inflight.current) return
    inflight.current = true
    client.updateEpisode(ep.slug, { position: to }).then(
      () => {
        inflight.current = false
        setCursor(to)
        setListKey((k) => k + 1)
        changed()
        toast.show('Saved')
      },
      (err) => {
        inflight.current = false
        setMode({ name: 'menu', error: errorMessage(err) })
      },
    )
  }

  useKeys(
    (input, key) => {
      if (key.escape) pop()
      else if (input === 'a' && writable) setMode({ name: 'url', url: '' })
      else if (key.shift && key.upArrow) moveEpisode(cursor, -1)
      else if (key.shift && key.downArrow) moveEpisode(cursor, 1)
    },
    { isActive: mode.name === 'menu' },
  )

  if (!s || !current) {
    return (
      <Frame title={season} hints="esc back">
        {data.error ? (
          <ErrorText>{data.error}</ErrorText>
        ) : s ? (
          <ErrorText>No season "{season}"</ErrorText>
        ) : (
          <Loading />
        )}
      </Frame>
    )
  }

  const items: ListItem<SeasonAction>[] = [
    ...current.episodes.map((e, index) => ({
      key: e.slug,
      label: `${index + 1}. ${e.title}`,
      detail: `${e.airDate} · ${formatLength(e.durationS)}`,
      value: { type: 'episode', slug: e.slug, index } as SeasonAction,
    })),
    ...(writable
      ? ([
          { key: 'add', label: '+ Add an episode', value: { type: 'add' } },
          {
            key: 'sep:season',
            label: 'Season',
            value: { type: 'sep' },
            separator: true,
          },
          {
            key: 'rename',
            label: 'Rename season',
            value: { type: 'rename' },
            dim: true,
          },
          {
            key: 'delete',
            label: 'Delete season',
            value: { type: 'delete' },
            dim: true,
          },
        ] as ListItem<SeasonAction>[])
      : []),
  ]

  const lookUp = (url: string) => {
    let youtubeId: string
    try {
      youtubeId = youtubeIdFrom(url)
    } catch (err) {
      setMode({ name: 'url', url, error: errorMessage(err) })
      return
    }
    setMode({ name: 'url', url, busy: true })
    fetchYouTubeVideo(youtubeId).then(
      (info) => {
        setFormFocus(0)
        setMode({
          name: 'details',
          youtubeId,
          values: {
            title: info.title,
            date: info.publishDate ?? '',
            length: info.durationS ? formatLength(info.durationS) : '',
          },
        })
      },
      // Lookup is a convenience; let the details be typed in instead.
      () => {
        setFormFocus(0)
        setMode({
          name: 'details',
          youtubeId,
          values: { title: '', date: '', length: '' },
          error: 'Couldn’t read the video from YouTube. Fill these in.',
        })
      },
    )
  }

  const addEpisode = (youtubeId: string, values: EpisodeDraft) => {
    setMode({ name: 'details', youtubeId, values, busy: true })
    Promise.resolve()
      .then(() =>
        client.createEpisode(s.slug, current.slug, {
          title: values.title.trim(),
          youtubeId,
          airDate: values.date.trim(),
          durationS: parseDuration(values.length),
        }),
      )
      .then(
        () => {
          changed()
          setMode({ name: 'menu' })
          toast.show('Added')
        },
        (err) =>
          setMode({
            name: 'details',
            youtubeId,
            values,
            error: errorMessage(err),
          }),
      )
  }

  const reorder = (input: string, { value: a }: ListItem<SeasonAction>) => {
    if (a.type !== 'episode' || !writable) return
    if (input === 'K' || input === '[') moveEpisode(a.index, -1)
    else if (input === 'J' || input === ']') moveEpisode(a.index, 1)
  }

  const overlay =
    mode.name === 'url' ? (
      <Popup
        title="Add episode"
        width={64}
        hints={mode.busy ? undefined : 'enter look up · esc cancel'}
      >
        <Form
          fields={[
            {
              key: 'url',
              label: 'YouTube',
              placeholder: 'https://youtu.be/…',
            },
          ]}
          values={{ url: mode.url }}
          isActive={!mode.busy}
          onChange={({ url }) => setMode({ name: 'url', url: url ?? '' })}
          onSubmit={() => lookUp(mode.url)}
          onCancel={() => setMode({ name: 'menu' })}
        />
        {mode.busy ? (
          <box marginTop={1}>
            <Loading label="Looking up on YouTube" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : mode.name === 'details' ? (
      <Popup
        title="Add episode"
        width={68}
        hints={
          mode.busy ? undefined : formHints(EPISODE_DETAIL_FIELDS, formFocus)
        }
      >
        <Text dim>https://youtu.be/{mode.youtubeId}</Text>
        <box marginTop={1}>
          <Form
            fields={EPISODE_DETAIL_FIELDS}
            values={mode.values}
            isActive={!mode.busy}
            onChange={(v) =>
              setMode({ ...mode, values: { ...mode.values, ...v } })
            }
            onFocusChange={setFormFocus}
            onSubmit={() => addEpisode(mode.youtubeId, mode.values)}
            onCancel={() => setMode({ name: 'menu' })}
          />
        </box>
        {mode.busy ? (
          <box marginTop={1}>
            <Loading label="Adding" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : mode.name === 'rename' ? (
      <FieldEditorPopup
        title="Rename season"
        field={{ key: 'title', label: 'Title' }}
        initial={current.title}
        onSave={async (title) => {
          await client.updateSeason(s.slug, current.slug, {
            title: title.trim(),
          })
          changed()
        }}
        onDone={() => setMode({ name: 'menu' })}
        onSaved={() => toast.show('Saved')}
      />
    ) : mode.name === 'delete' ? (
      <ConfirmPopup
        title="Delete season"
        confirmLabel="delete"
        destructive
        busy={mode.busy}
        busyLabel="Deleting"
        error={mode.error}
        message={`Delete “${current.title}” and its ${plural(current.episodes.length, 'episode')}?`}
        onYes={() => {
          if (inflight.current) return
          inflight.current = true
          setMode({ name: 'delete', busy: true })
          client.deleteSeason(s.slug, current.slug).then(
            () => {
              changed()
              pop()
            },
            (err) => {
              inflight.current = false
              setMode({ name: 'delete', error: errorMessage(err) })
            },
          )
        }}
        onNo={() => setMode({ name: 'menu' })}
      />
    ) : null

  return (
    <Frame
      title={`${s.name} › ${current.title}`}
      overlay={overlay}
      status={toast.message}
      hints={`↑↓ move · enter select · esc back${writable ? ' · a add' : ''}${writable && current.episodes.length > 1 ? ` · ${REORDER_HINT}` : ''}`}
    >
      <box marginBottom={1}>
        <Text dim>
          {current.slug} · {plural(current.episodes.length, 'episode')}
        </Text>
      </box>

      <SelectList
        key={listKey}
        items={items}
        height={height}
        initialIndex={cursor}
        onHighlight={setCursor}
        isActive={mode.name === 'menu'}
        empty="No episodes yet."
        onSelect={({ value: a }) => {
          if (a.type === 'episode') push({ name: 'episode', slug: a.slug })
          else if (a.type === 'add') setMode({ name: 'url', url: '' })
          else if (a.type === 'rename') setMode({ name: 'rename' })
          else if (a.type === 'delete') setMode({ name: 'delete' })
        }}
        onKey={reorder}
      />
      {mode.name === 'menu' && mode.error ? (
        <ErrorText>{mode.error}</ErrorText>
      ) : null}
    </Frame>
  )
}

// One episode

type EpisodeField = 'title' | 'airDate' | 'length' | 'youtube' | 'thumbnailUrl'

const episodeFields: Record<EpisodeField, FormField> = {
  title: { key: 'title', label: 'Title', wrap: true },
  airDate: { key: 'airDate', label: 'Aired', placeholder: 'YYYY-MM-DD' },
  length: { key: 'length', label: 'Length', placeholder: 'H:MM:SS' },
  youtube: {
    key: 'youtube',
    label: 'YouTube',
    placeholder: 'https://youtu.be/…',
  },
  thumbnailUrl: {
    key: 'thumbnailUrl',
    label: 'Thumbnail',
    placeholder: 'https://… (empty to use YouTube’s)',
  },
}

function episodePatch(key: EpisodeField, value: string): UpdateEpisodeInput {
  const v = value.trim()
  if (key === 'length') return { durationS: parseDuration(v) }
  if (key === 'youtube') return { youtubeId: youtubeIdFrom(v) }
  if (key === 'thumbnailUrl') return { thumbnailUrl: v || null }
  return { [key]: v }
}

type EpisodeAction =
  { type: 'field'; key: EpisodeField } | { type: 'season' } | { type: 'delete' }

type EpisodeMode =
  | { name: 'menu'; error?: string }
  | { name: 'field'; key: EpisodeField }
  | { name: 'season'; busy?: boolean; error?: string }
  | { name: 'delete'; busy?: boolean; error?: string }

export function Episode({ slug }: { slug: string }) {
  const client = useClient()
  const { pop, revision, changed, canWrite, config } = useApp()
  const data = useAsync(
    async () => {
      const episode = await client.getEpisode(slug)
      const show: ApiShow = await client.getShow(episode.show)
      return { episode, show }
    },
    [client, slug, revision],
    [client, slug],
  )
  const [mode, setMode] = useState<EpisodeMode>({ name: 'menu' })
  const inflight = useRef(false)
  const toast = useToast()
  const height = useBodyHeight(8)

  useKeys(
    (_, key) => {
      if (key.escape) pop()
    },
    { isActive: mode.name === 'menu' },
  )
  useKeys(
    (_, key) => {
      if (key.escape && mode.name === 'season' && !mode.busy) {
        setMode({ name: 'menu' })
      }
    },
    { isActive: mode.name === 'season' },
  )

  if (!data.data) {
    return (
      <Frame title={slug} hints="esc back">
        {data.error ? <ErrorText>{data.error}</ErrorText> : <Loading />}
      </Frame>
    )
  }
  const { episode: e, show } = data.data
  const seasonTitle =
    show.seasons.find((x) => x.slug === e.season)?.title ?? e.season
  const writable = canWrite(show.channel)

  const initial = (key: EpisodeField) =>
    key === 'length'
      ? formatLength(e.durationS)
      : key === 'youtube'
        ? `https://youtu.be/${e.youtubeId}`
        : (e[key] ?? '')

  const actions: ListItem<EpisodeAction>[] = writable
    ? [
        ...(Object.keys(episodeFields) as EpisodeField[]).map((key) => ({
          key,
          label: `Edit ${episodeFields[key].label.toLowerCase()}`,
          value: { type: 'field', key } as EpisodeAction,
        })),
        ...(show.seasons.length > 1
          ? [
              {
                key: 'season',
                label: 'Move to another season',
                value: { type: 'season' } as EpisodeAction,
              },
            ]
          : []),
        { key: 'delete', label: 'Delete episode', value: { type: 'delete' } },
      ]
    : []

  const site = config.url?.replace(/\/+$/, '')

  const overlay =
    mode.name === 'field' ? (
      <FieldEditorPopup
        title={`Edit ${episodeFields[mode.key].label.toLowerCase()}`}
        field={episodeFields[mode.key]}
        initial={initial(mode.key)}
        onSave={async (value) => {
          await client.updateEpisode(slug, episodePatch(mode.key, value))
          changed()
        }}
        onDone={() => setMode({ name: 'menu' })}
        onSaved={() => toast.show('Saved')}
      />
    ) : mode.name === 'season' ? (
      <Popup
        title="Move to season"
        width={54}
        hints={mode.busy ? undefined : 'esc cancel'}
      >
        <SelectList
          items={show.seasons
            .filter((x) => x.slug !== e.season)
            .map((x) => ({ key: x.slug, label: x.title, value: x.slug }))}
          height={Math.min(10, height)}
          isActive={!mode.busy}
          onSelect={({ value }) => {
            setMode({ name: 'season', busy: true })
            client.updateEpisode(slug, { season: value }).then(
              () => {
                changed()
                setMode({ name: 'menu' })
                toast.show('Moved')
              },
              (err) => setMode({ name: 'season', error: errorMessage(err) }),
            )
          }}
        />
        {mode.busy ? (
          <box marginTop={1}>
            <Loading label="Moving" />
          </box>
        ) : null}
        {mode.error ? (
          <box marginTop={1}>
            <ErrorText>{mode.error}</ErrorText>
          </box>
        ) : null}
      </Popup>
    ) : mode.name === 'delete' ? (
      <ConfirmPopup
        title="Delete episode"
        confirmLabel="delete"
        destructive
        busy={mode.busy}
        busyLabel="Deleting"
        error={mode.error}
        message={`Delete episode “${e.title}”?`}
        onYes={() => {
          if (inflight.current) return
          inflight.current = true
          setMode({ name: 'delete', busy: true })
          client.deleteEpisode(slug).then(
            () => {
              changed()
              pop()
            },
            (err) => {
              inflight.current = false
              setMode({ name: 'delete', error: errorMessage(err) })
            },
          )
        }}
        onNo={() => setMode({ name: 'menu' })}
      />
    ) : null

  return (
    <Frame
      title={e.title}
      overlay={overlay}
      status={toast.message}
      hints={writable ? '↑↓ move · enter select · esc back' : 'esc back'}
    >
      <box marginBottom={1}>
        <Text dim>
          {show.name} › {seasonTitle}
        </Text>
        <box marginTop={1}>
          <Row
            label="Page"
            value={`${site}/shows/${show.slug}/${e.season}/${e.slug}`}
          />
          <Row label="YouTube" value={`https://youtu.be/${e.youtubeId}`} />
          <Row label="Aired" value={e.airDate} />
          <Row label="Length" value={formatLength(e.durationS)} />
        </box>
      </box>

      {writable ? (
        <SelectList
          items={actions}
          height={height}
          isActive={mode.name === 'menu'}
          onSelect={({ value: a }) =>
            a.type === 'field'
              ? setMode({ name: 'field', key: a.key })
              : a.type === 'season'
                ? setMode({ name: 'season' })
                : setMode({ name: 'delete' })
          }
        />
      ) : (
        <Text dim>This token can’t edit this show.</Text>
      )}
      {mode.name === 'menu' && mode.error ? (
        <ErrorText>{mode.error}</ErrorText>
      ) : null}
    </Frame>
  )
}
