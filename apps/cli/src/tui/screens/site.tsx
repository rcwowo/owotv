import {
  cardLayouts,
  cardSizes,
  DEFAULT_GRID_ROWS,
  DEFAULT_HERO_BUTTON,
  DEFAULT_ROW_LIMIT,
  homeSectionInfo,
  homeSectionTypes,
  type FaqEntry,
  type HomeSection,
  type HomeSectionType,
  type SiteLink,
  type SiteSettings,
  type SiteSettingsPatch,
  textStyles,
} from '@owotv/shared'
import { Box, Text } from 'ink'
import { useRef, useState } from 'react'
import { errorMessage } from '../../output'
import {
  formatValue,
  getPath,
  parseFieldValue,
  patchPath,
  sectionLabel,
  siteFields,
  type SiteField,
} from '../../site'
import {
  Confirm,
  ErrorText,
  Form,
  Frame,
  Loading,
  SelectList,
  useBodyHeight,
  type FormField,
  type ListItem,
} from '../components'
import { useApp, useClient, useKeys } from '../context'
import { useAsync } from '../hooks'

type Save = (patch: SiteSettingsPatch) => Promise<void>

type MenuValue =
  | { type: 'field'; field: SiteField }
  | { type: 'links' }
  | { type: 'home' }
  | { type: 'faq' }

type Mode =
  | { name: 'menu' }
  | {
      name: 'field'
      field: SiteField
      value: string
      error?: string
      busy?: boolean
    }
  | { name: 'toggle'; error?: string }
  | { name: 'links' }
  | { name: 'home' }
  | { name: 'faq' }

const clip = (text: string, max = 48) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function Site() {
  const client = useClient()
  const { pop, revision, changed } = useApp()
  /** Counts saves, so a fetch knows which saves it can include. */
  const saves = useRef(0)
  const site = useAsync(async () => {
    const after = saves.current
    return { after, data: await client.getSite() }
  }, [client, revision])
  /**
   * What the last save returned. A fetch that started before that save may
   * still finish with older settings, so it only wins once a fetch started
   * after it has come back.
   */
  const [saved, setSaved] = useState<{ after: number; data: SiteSettings }>()
  const [mode, setMode] = useState<Mode>({ name: 'menu' })
  const [cursor, setCursor] = useState(0)
  const height = useBodyHeight(3)

  useKeys(
    (_, key) => {
      if (key.escape) pop()
    },
    { isActive: mode.name === 'menu' || mode.name === 'toggle' },
  )

  const save: Save = async (patch) => {
    const data = await client.updateSite(patch)
    setSaved({ after: ++saves.current, data })
    changed()
  }

  const s =
    saved && (!site.data || site.data.after < saved.after)
      ? saved.data
      : site.data?.data
  if (!s) {
    return (
      <Frame title="Site" hints="esc back">
        {site.error ? <ErrorText>{site.error}</ErrorText> : <Loading />}
      </Frame>
    )
  }

  const back = () => setMode({ name: 'menu' })

  if (mode.name === 'links') {
    return <LinksEditor site={s} save={save} onBack={back} />
  }
  if (mode.name === 'home') {
    return <HomeEditor site={s} save={save} onBack={back} />
  }
  if (mode.name === 'faq') {
    return <FaqEditor site={s} save={save} onBack={back} />
  }

  const items: ListItem<MenuValue>[] = [
    ...siteFields.map((field) => ({
      key: field.path,
      label: field.label,
      detail: clip(formatValue(getPath(s, field.path))),
      value: { type: 'field', field } as MenuValue,
    })),
    {
      key: 'links',
      label: 'Footer links',
      detail: plural(s.footer.links.length, 'link'),
      value: { type: 'links' },
    },
    {
      key: 'home',
      label: 'Home page',
      detail: plural(s.home.length, 'section'),
      value: { type: 'home' },
    },
    {
      key: 'faq',
      label: 'FAQ',
      detail: plural(s.faq.length, 'question'),
      value: { type: 'faq' },
    },
  ]

  const onSelect = ({ value }: ListItem<MenuValue>) => {
    if (value.type !== 'field') return setMode({ name: value.type } as Mode)
    const { field } = value
    if (field.kind === 'boolean') {
      // Toggles straight away; there's nothing to type.
      setMode({ name: 'toggle' })
      save(patchPath(s, field.path, !getPath(s, field.path))).then(
        () => setMode({ name: 'menu' }),
        (err) => setMode({ name: 'toggle', error: errorMessage(err) }),
      )
      return
    }
    const current = getPath(s, field.path)
    setMode({
      name: 'field',
      field,
      value: current == null ? '' : String(current),
    })
  }

  const saveField = (field: SiteField, value: string) => {
    setMode({ name: 'field', field, value, busy: true })
    parseFieldValue(client, field, value)
      .then((parsed) => save(patchPath(s, field.path, parsed)))
      .then(back, (err) =>
        setMode({ name: 'field', field, value, error: errorMessage(err) }),
      )
  }

  return (
    <Frame
      title="Site"
      hints={
        mode.name === 'field'
          ? 'enter save · esc cancel'
          : '↑↓ move · enter edit · esc back'
      }
    >
      {mode.name === 'menu' || mode.name === 'toggle' ? (
        <Box flexDirection="column">
          <SelectList
            items={items}
            height={height}
            initialIndex={cursor}
            onHighlight={setCursor}
            isActive={
              mode.name === 'menu' || (mode.name === 'toggle' && !!mode.error)
            }
            onSelect={onSelect}
          />
          {mode.name === 'toggle' && !mode.error ? (
            <Loading label="Saving" />
          ) : null}
          {mode.name === 'toggle' && mode.error ? (
            <ErrorText>{mode.error}</ErrorText>
          ) : null}
          <Box marginTop={1}>
            <Text dimColor>
              Run `owotv site edit` to edit everything at once as JSON.
            </Text>
          </Box>
        </Box>
      ) : null}

      {mode.name === 'field' ? (
        <Box flexDirection="column">
          <Text dimColor>{mode.field.help}</Text>
          {mode.field.kind === 'image' ? (
            <Text dimColor>
              A URL, a path on the site, or a local file to upload. Leave empty
              for none.
            </Text>
          ) : null}
          <Box marginTop={1}>
            <Form
              fields={[{ key: 'value', label: mode.field.label }]}
              values={{ value: mode.value }}
              onChange={({ value }) => setMode({ ...mode, value: value ?? '' })}
              isActive={!mode.busy}
              onSubmit={() => saveField(mode.field, mode.value)}
              onCancel={back}
            />
          </Box>
          {mode.busy ? <Loading label="Saving" /> : null}
          {mode.error ? <ErrorText>{mode.error}</ErrorText> : null}
        </Box>
      ) : null}
    </Frame>
  )
}

type ListMode<T> =
  | { name: 'list' }
  | { name: 'pickType' }
  | {
      name: 'form'
      index: number | null
      item: T
      values: Record<string, string>
    }
  | { name: 'delete'; index: number; item: T }

/**
 * Edits a list of settings: enter edits, `a` adds, `d` deletes, and
 * shift+↑↓ (or K/J) moves. Every change is saved as it's made.
 */
function ListEditor<T>({
  title,
  items,
  save,
  onBack,
  label,
  detail,
  fields,
  toValues,
  fromValues,
  newItem,
  pickType,
  note,
}: {
  title: string
  items: T[]
  save: (items: T[]) => Promise<void>
  onBack: () => void
  label: (item: T) => string
  detail?: (item: T) => string | undefined
  fields: (item: T) => FormField[]
  toValues: (item: T) => Record<string, string>
  fromValues: (item: T, values: Record<string, string>) => T
  /** A blank item to add, or undefined when `pickType` chooses one first. */
  newItem?: () => T
  pickType?: { items: ListItem<T>[] }
  note?: string
}) {
  const [mode, setMode] = useState<ListMode<T>>({ name: 'list' })
  const [cursor, setCursor] = useState(0)
  const [listKey, setListKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const height = useBodyHeight(4)
  /** Moves to another step. An error belongs to the step that made it. */
  const go = (next: ListMode<T>) => {
    setError(undefined)
    setMode(next)
  }

  /**
   * `index`, if `item` (read when a step began) is still there, else -1. The
   * list can change under an open step when a refetch brings in edits from
   * elsewhere, and then the step is abandoned rather than guessed at.
   */
  const locate = (index: number, item: T) =>
    JSON.stringify(items[index]) === JSON.stringify(item) ? index : -1
  const changedElsewhere = () => {
    setMode({ name: 'list' })
    setError(
      'That item was changed elsewhere, so nothing was saved. Try again.',
    )
  }

  const run = (next: T[], after: () => void) => {
    setBusy(true)
    setError(undefined)
    save(next).then(
      () => {
        setBusy(false)
        after()
      },
      (err) => {
        setBusy(false)
        setError(errorMessage(err))
      },
    )
  }

  const move = (from: number, by: number) => {
    const to = from + by
    if (busy || from >= items.length || to < 0 || to >= items.length) return
    const next = [...items]
    ;[next[from], next[to]] = [next[to]!, next[from]!]
    run(next, () => {
      setCursor(to)
      setListKey((k) => k + 1)
    })
  }

  const startAdd = () => {
    if (pickType) go({ name: 'pickType' })
    else if (newItem) {
      const item = newItem()
      go({ name: 'form', index: null, item, values: toValues(item) })
    }
  }

  useKeys(
    (input, key) => {
      if (busy) return
      if (key.escape) onBack()
      else if (key.shift && key.upArrow) move(cursor, -1)
      else if (key.shift && key.downArrow) move(cursor, 1)
      else if (input === 'K') move(cursor, -1)
      else if (input === 'J') move(cursor, 1)
      else if (input === 'a') startAdd()
      else if (input === 'd' && cursor < items.length) {
        go({ name: 'delete', index: cursor, item: items[cursor]! })
      }
    },
    { isActive: mode.name === 'list' },
  )
  useKeys(
    (_, key) => {
      if (key.escape) setMode({ name: 'list' })
    },
    { isActive: mode.name === 'pickType' },
  )

  const listItems: ListItem<number>[] = [
    ...items.map((item, i) => ({
      key: String(i),
      label: label(item),
      detail: detail?.(item),
      value: i,
    })),
    { key: '+', label: '+ Add', value: -1 },
  ]

  const submitForm = () => {
    if (mode.name !== 'form') return
    let item: T
    try {
      item = fromValues(mode.item, mode.values)
    } catch (err) {
      return setError(errorMessage(err))
    }
    const index = mode.index === null ? null : locate(mode.index, mode.item)
    if (index === -1) return changedElsewhere()
    const next = [...items]
    if (index === null) next.push(item)
    else next[index] = item
    const at = index ?? next.length - 1
    run(next, () => {
      setCursor(at)
      setMode({ name: 'list' })
    })
  }

  return (
    <Frame
      title={`Site › ${title}`}
      hints={
        mode.name === 'list'
          ? '↑↓ move · enter edit · a add · d delete · K/J reorder · esc back'
          : mode.name === 'form'
            ? '↑↓ field · enter next/save · esc cancel'
            : mode.name === 'pickType'
              ? '↑↓ move · enter choose · esc cancel'
              : ''
      }
    >
      {mode.name === 'list' ? (
        <Box flexDirection="column">
          <SelectList
            key={listKey}
            items={listItems}
            height={height}
            initialIndex={cursor}
            onHighlight={setCursor}
            isActive={!busy}
            onSelect={({ value }) => {
              if (value < 0) return startAdd()
              const item = items[value]!
              go({
                name: 'form',
                index: value,
                item,
                values: toValues(item),
              })
            }}
          />
          {note ? (
            <Box marginTop={1}>
              <Text dimColor>{note}</Text>
            </Box>
          ) : null}
        </Box>
      ) : null}

      {mode.name === 'pickType' && pickType ? (
        <Box flexDirection="column">
          <Text>Add which kind of section?</Text>
          <SelectList
            items={pickType.items}
            height={height}
            onSelect={({ value }) =>
              go({
                name: 'form',
                index: null,
                item: value,
                values: toValues(value),
              })
            }
          />
        </Box>
      ) : null}

      {mode.name === 'form' ? (
        <Box flexDirection="column">
          <Text bold>{mode.index === null ? 'New' : label(mode.item)}</Text>
          <Box marginTop={1}>
            <Form
              fields={fields(mode.item)}
              values={mode.values}
              onChange={(values) => setMode({ ...mode, values })}
              isActive={!busy}
              onSubmit={submitForm}
              onCancel={() => {
                setError(undefined)
                setMode({ name: 'list' })
              }}
            />
          </Box>
        </Box>
      ) : null}

      {mode.name === 'delete' && !busy ? (
        <Confirm
          message={`Remove ${label(mode.item)}?`}
          onYes={() => {
            const index = locate(mode.index, mode.item)
            if (index === -1) return changedElsewhere()
            run(
              items.filter((_, i) => i !== index),
              () => {
                setCursor(Math.max(0, index - 1))
                setMode({ name: 'list' })
              },
            )
          }}
          onNo={() => {
            setError(undefined)
            setMode({ name: 'list' })
          }}
        />
      ) : null}

      {busy ? <Loading label="Saving" /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Frame>
  )
}

const LONG_TEXT_NOTE =
  'Text can use [links](https://…) and **bold**. For several paragraphs, use `owotv site edit`.'

function LinksEditor({ site, save, onBack }: EditorProps) {
  return (
    <ListEditor<SiteLink>
      title="Footer links"
      items={site.footer.links}
      save={(links) => save({ footer: { ...site.footer, links } })}
      onBack={onBack}
      label={(l) => l.label || 'New link'}
      detail={(l) => clip(l.href, 40)}
      fields={() => [
        { key: 'label', label: 'Label' },
        {
          key: 'href',
          label: 'Link',
          placeholder: 'https://…, mailto:…, or /path',
        },
      ]}
      toValues={(l) => ({ label: l.label, href: l.href })}
      fromValues={(_, v) => ({
        label: v.label?.trim() ?? '',
        href: v.href?.trim() ?? '',
      })}
      newItem={() => ({ label: '', href: '' })}
    />
  )
}

function FaqEditor({ site, save, onBack }: EditorProps) {
  return (
    <ListEditor<FaqEntry>
      title="FAQ"
      items={site.faq}
      save={(faq) => save({ faq })}
      onBack={onBack}
      label={(e) => e.question || 'New question'}
      fields={() => [
        { key: 'question', label: 'Question' },
        { key: 'answer', label: 'Answer' },
      ]}
      toValues={(e) => ({ question: e.question, answer: e.answer })}
      fromValues={(_, v) => ({
        question: v.question?.trim() ?? '',
        answer: v.answer?.trim() ?? '',
      })}
      newItem={() => ({ question: '', answer: '' })}
      note={`${LONG_TEXT_NOTE} {name} is replaced with the site name.`}
    />
  )
}

interface EditorProps {
  site: SiteSettings
  save: Save
  onBack: () => void
}

function sectionFields(section: HomeSection): FormField[] {
  const info = homeSectionInfo[section.type]
  const title: FormField = {
    key: 'title',
    label: 'Heading',
    placeholder: info.title || 'none',
  }
  switch (section.type) {
    case 'hero':
      return [
        {
          key: 'buttonLabel',
          label: 'Button',
          placeholder: DEFAULT_HERO_BUTTON,
        },
      ]
    case 'vods':
    case 'shows':
    case 'channels':
    case 'games':
      return [
        title,
        { key: 'layout', label: 'Layout', options: cardLayouts },
        { key: 'size', label: 'Card size', options: cardSizes },
        {
          key: 'rows',
          label: 'Rows (grid)',
          placeholder: String(DEFAULT_GRID_ROWS),
        },
        {
          key: 'limit',
          label: 'How many',
          placeholder:
            section.type === 'vods' || section.type === 'games'
              ? `${DEFAULT_ROW_LIMIT} in a row, all that fit in a grid`
              : 'all',
        },
      ]
    case 'text':
      return [
        title,
        { key: 'style', label: 'Style', options: textStyles },
        { key: 'body', label: 'Text' },
      ]
    default:
      return [title]
  }
}

/** What an option field shows when the section leaves it out. */
const optionDefaults: Record<string, string> = {
  layout: 'row',
  size: 'medium',
  style: 'default',
}

const numberFields: Record<string, string> = {
  rows: 'Rows',
  limit: 'How many',
}

function sectionValues(section: HomeSection): Record<string, string> {
  const values: Record<string, string> = {}
  for (const field of sectionFields(section)) {
    if (field.options) values[field.key] = optionDefaults[field.key] ?? ''
  }
  for (const [key, value] of Object.entries(section)) {
    if (key !== 'type' && value !== undefined) values[key] = String(value)
  }
  return values
}

function sectionFromValues(
  section: HomeSection,
  values: Record<string, string>,
): HomeSection {
  const out: Record<string, unknown> = { type: section.type }
  for (const field of sectionFields(section)) {
    const v = values[field.key]?.trim()
    if (!v || v === optionDefaults[field.key]) continue
    const numberLabel = numberFields[field.key]
    if (numberLabel) {
      const n = Number(v)
      if (!Number.isInteger(n))
        throw new Error(`“${numberLabel}” must be a whole number.`)
      out[field.key] = n
    } else out[field.key] = v
  }
  return out as HomeSection
}

function HomeEditor({ site, save, onBack }: EditorProps) {
  const pick: ListItem<HomeSection>[] = homeSectionTypes.map(
    (type: HomeSectionType) => ({
      key: type,
      label: homeSectionInfo[type].label,
      detail: homeSectionInfo[type].description,
      value: (type === 'text' ? { type, body: '' } : { type }) as HomeSection,
    }),
  )
  return (
    <ListEditor<HomeSection>
      title="Home page"
      items={site.home}
      save={(home) => save({ home })}
      onBack={onBack}
      label={sectionLabel}
      detail={(s) => homeSectionInfo[s.type].description}
      fields={sectionFields}
      toValues={sectionValues}
      fromValues={sectionFromValues}
      pickType={{ items: pick }}
      note={`Top to bottom. Explore, FAQ and text panels sit side by side in pairs. Empty sections are hidden. Pick layout, size and style with ←→. ${LONG_TEXT_NOTE}`}
    />
  )
}
