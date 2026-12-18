import {
  TextAttributes,
  type KeyBinding,
  type MouseEvent,
  type TextareaRenderable,
} from '@opentui/core'
import {
  useKeyboard,
  usePaste,
  useRenderer,
  useTerminalDimensions,
} from '@opentui/react'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ScreenDepth,
  useApp,
  useCaptureKeys,
  useKeys,
  useScreenActive,
  type Tab,
} from './context'
import type { TaskState } from './hooks'

export const ACCENT = '#ed5fa6'
const MUTED = '#6c6c7a'

const InsideText = createContext(false)

/**
 * Styled text. The outermost one is a text block and any nested inside it
 * are spans, so styles can be mixed within a line.
 */
export function Text({
  fg,
  bg,
  bold,
  dim,
  truncate,
  children,
}: {
  fg?: string
  bg?: string
  bold?: boolean
  dim?: boolean
  /** One line, cut off with … instead of wrapping. */
  truncate?: boolean
  children?: ReactNode
}) {
  const attributes =
    (bold ? TextAttributes.BOLD : 0) | (dim ? TextAttributes.DIM : 0)
  if (useContext(InsideText)) {
    return (
      <span fg={fg} bg={bg} attributes={attributes}>
        {children}
      </span>
    )
  }
  return (
    <InsideText.Provider value>
      <text
        fg={fg}
        bg={bg}
        attributes={attributes}
        wrapMode={truncate ? 'none' : 'word'}
        truncate={truncate}
        flexShrink={truncate ? 1 : undefined}
      >
        {children}
      </text>
    </InsideText.Provider>
  )
}

interface Hint {
  key: string
  label: string
}

function parseHints(hints: string): Hint[] {
  if (!hints) return []
  return hints.split(' · ').map((part) => {
    const m = /^(\[ \]|\S+)\s+(.*)$/.exec(part)
    return m ? { key: m[1]!, label: m[2]! } : { key: '', label: part }
  })
}

function HintList({ hints }: { hints: Hint[] }) {
  return (
    <Text truncate>
      {hints.map((h, i) => (
        <Text key={i}>
          {i ? '   ' : null}
          {h.key ? <Text bold>{h.key} </Text> : null}
          <Text fg={MUTED}>{h.label}</Text>
        </Text>
      ))}
    </Text>
  )
}

/** Keys for moving around, as opposed to a screen's own actions. */
const NAV_KEYS = new Set([
  '↑↓',
  '↑↓/tab',
  '←→',
  'enter',
  'esc',
  'tab',
  'type',
  'q',
])

/**
 * The footer: navigation keys on the left, the screen's own actions on the
 * right.
 */
function HintBar({ hints, root }: { hints: string; root: boolean }) {
  const all = parseHints(hints).filter(
    // A tab's first screen has nothing to go back to.
    (h) => !(root && h.key === 'esc' && h.label === 'back'),
  )
  const nav = all.filter((h) => NAV_KEYS.has(h.key))
  const actions = all.filter((h) => !NAV_KEYS.has(h.key))
  // Only while the screen is in its usual state: "esc back" is missing while
  // a form, prompt or filter has the keys.
  if (root && hints.includes('esc back')) nav.push({ key: 'q', label: 'quit' })
  if (!nav.length && !actions.length) return <box height={1} />
  return (
    <box flexDirection="row" justifyContent="space-between" gap={4}>
      <HintList hints={nav} />
      <HintList hints={actions} />
    </box>
  )
}

export const TABS: { id: Tab; label: string }[] = [
  { id: 'vods', label: 'VODs' },
  { id: 'shows', label: 'Shows' },
  { id: 'channels', label: 'Channels' },
  { id: 'settings', label: 'Settings' },
]

/** The instance in use and the tabs, above every screen. */
export function TopBar({
  tab,
  onTab,
}: {
  tab: Tab
  onTab: (tab: Tab) => void
}) {
  const { config, me, meError } = useApp()
  const host = config.url ? (URL.parse(config.url)?.host ?? config.url) : ''
  const name = config.instance ?? host
  return (
    <box paddingX={1}>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <Text bold fg={ACCENT}>
          owoTV
        </Text>
        <box flexDirection="row" gap={2} flexShrink={1}>
          {config.url ? (
            <Text truncate>
              <Text fg={ACCENT}>● </Text>
              <Text bold>{name}</Text>
              <Text fg={MUTED}>
                {name !== host ? `  ${host}` : ''}
                {me
                  ? ` · ${me.name} (${me.role}${me.channel ? `, ${me.channel}` : ''})`
                  : ''}
              </Text>
              {meError ? <Text fg="red"> · sign-in failed</Text> : null}
            </Text>
          ) : (
            <Text fg={MUTED}>○ no instance</Text>
          )}
          <box flexShrink={0}>
            <Text>
              <Text bold>i </Text>
              <Text fg={MUTED}>{config.url ? 'switch' : 'add'}</Text>
            </Text>
          </box>
        </box>
      </box>
      <box flexDirection="row" gap={1}>
        {TABS.map((t, i) => {
          const on = t.id === tab
          return (
            <box key={t.id} onMouseDown={() => onTab(t.id)}>
              <Text
                bg={on ? ACCENT : undefined}
                fg={on ? '#000000' : undefined}
              >
                {' '}
                <Text bold fg={on ? '#000000' : MUTED}>
                  {i + 1}
                </Text>{' '}
                <Text bold={on}>{t.label}</Text>{' '}
              </Text>
            </box>
          )
        })}
      </box>
    </box>
  )
}

/** Rows the top bar takes. */
export const TOP_BAR_ROWS = 2

/**
 * A screen in a tab: its content in a bordered box (with optional contextual
 * tip and transient status toast at the bottom inside the box), and keybinds
 * below outside the box (navigation on the left, tab actions on the right).
 */
export function Frame({
  title,
  hints,
  tip,
  status,
  overlay,
  children,
}: {
  title?: string
  /** Keybinds shown outside at the bottom of the container. */
  hints?: string
  /** Short contextual tip shown at the bottom inside the container. */
  tip?: string
  /** Transient status toast shown at the bottom-right inside the container. */
  status?: string
  overlay?: ReactNode
  children: ReactNode
}) {
  const { height } = useTerminalDimensions()
  const root = useContext(ScreenDepth) === 0
  return (
    <box height={height - TOP_BAR_ROWS} paddingX={1}>
      <box
        flexGrow={1}
        border
        borderStyle="rounded"
        borderColor={MUTED}
        title={title ? ` ${title} ` : undefined}
        titleColor={ACCENT}
        paddingX={1}
        overflow="hidden"
      >
        <box flexGrow={1} overflow="hidden">
          {children}
        </box>
        {tip || status ? (
          <box
            flexDirection="row"
            justifyContent="space-between"
            gap={2}
            flexShrink={0}
          >
            <box flexShrink={1} minWidth={0}>
              {tip ? (
                <Text dim truncate>
                  {tip}
                </Text>
              ) : null}
            </box>
            {status ? (
              <box flexShrink={0}>
                <Text fg="green">✓ {status}</Text>
              </box>
            ) : null}
          </box>
        ) : null}
      </box>
      {overlay ? (
        <box height={1} />
      ) : (
        <HintBar hints={hints ?? ''} root={root} />
      )}
      {overlay}
    </box>
  )
}

/** Rows left for a screen's body after the frame and `reserved` lines. */
export function useBodyHeight(reserved = 0) {
  const { height } = useTerminalDimensions()
  return Math.max(3, height - TOP_BAR_ROWS - 3 - reserved)
}

/** A centered modal layer over the current container. */
export function Popup({
  title,
  hints,
  tip,
  width = 64,
  borderColor = ACCENT,
  zIndex = 10,
  children,
}: {
  title: string
  hints?: string
  /** Short contextual tip shown at the bottom inside the popup. */
  tip?: string
  width?: number
  borderColor?: string
  zIndex?: number
  children: ReactNode
}) {
  useCaptureKeys()
  const term = useTerminalDimensions()
  const renderer = useRenderer()
  const bg = renderer.themeMode === 'light' ? '#f7f2f5' : '#1e1b22'
  const parsed = hints ? parseHints(hints) : []
  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
      zIndex={zIndex}
    >
      <box
        width={Math.min(width, term.width - 4)}
        maxHeight={term.height - 4}
        border
        borderStyle="rounded"
        borderColor={borderColor}
        title={` ${title} `}
        titleColor={borderColor}
        backgroundColor={bg}
        paddingX={2}
        paddingY={1}
      >
        {children}
        {tip ? (
          <box marginTop={1} flexShrink={0}>
            <Text dim>{tip}</Text>
          </box>
        ) : null}
        {parsed.length ? (
          <box marginTop={1} flexShrink={0}>
            <HintList hints={parsed} />
          </box>
        ) : null}
      </box>
    </box>
  )
}

/** A centered popup for editing a single form field. */
export function FieldPopup({
  title,
  field,
  value,
  onChange,
  tip,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  title: string
  field: FormField
  value: string
  onChange: (value: string) => void
  tip?: string
  busy?: boolean
  error?: string
  onSubmit: () => void
  onCancel: () => void
}) {
  const fields = [{ ...field, key: 'value' }]
  return (
    <Popup
      title={title}
      width={68}
      tip={tip}
      hints={busy ? undefined : formHints(fields, 0)}
    >
      <Form
        fields={fields}
        values={{ value }}
        isActive={!busy}
        onChange={({ value: v }) => onChange(v ?? '')}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
      {busy ? (
        <box marginTop={1}>
          <Loading label="Saving" />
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

/** Manages `/` filtering on a list screen. */
export function useListFilter(isActive: boolean) {
  const [filter, setFilter] = useState('')
  const [filtering, setFiltering] = useState(false)

  useKeys(
    (input, key) => {
      if (input === '/') setFiltering(true)
      else if (key.escape && filter) setFilter('')
    },
    { isActive: isActive && !filtering },
  )
  useKeys(
    (_, key) => {
      if (key.escape) {
        setFilter('')
        setFiltering(false)
      }
    },
    { isActive: isActive && filtering },
  )

  return {
    filter,
    setFilter,
    filtering,
    done: () => setFiltering(false),
    clear: () => {
      setFilter('')
      setFiltering(false)
    },
  }
}

/** Reusable `/` filter input shown above a list. */
export function FilterBar({
  value,
  onChange,
  active,
  onDone,
}: {
  value: string
  onChange: (value: string) => void
  active: boolean
  onDone: () => void
}) {
  const screenActive = useScreenActive()
  if (!active && !value) return null
  return (
    <box flexDirection="row" marginBottom={1}>
      <Text fg={active ? ACCENT : MUTED}>/ </Text>
      <TextInput
        value={value}
        onChange={onChange}
        focus={active && screenActive}
        onSubmit={onDone}
      />
    </box>
  )
}

/** A confirmation dialog rendered as a centered popup over the current screen. */
export function ConfirmPopup({
  title = 'Confirm',
  message,
  detail,
  confirmLabel = 'confirm',
  destructive,
  enterConfirms,
  busy,
  busyLabel = 'Working',
  error,
  onYes,
  onNo,
}: {
  title?: string
  message: ReactNode
  detail?: string
  confirmLabel?: string
  destructive?: boolean
  /** When true, Enter also confirms (useful for non-destructive prompts). */
  enterConfirms?: boolean
  busy?: boolean
  busyLabel?: string
  error?: string
  onYes: () => void
  onNo: () => void
}) {
  useKeys(
    (input, key) => {
      if (busy) return
      if (input === 'y' || input === 'Y' || (enterConfirms && key.return)) {
        onYes()
      } else if (
        input === 'n' ||
        input === 'N' ||
        key.escape ||
        (!enterConfirms && key.return)
      ) {
        onNo()
      }
    },
    { isActive: !busy },
  )
  return (
    <Popup
      title={title}
      width={58}
      borderColor={destructive ? 'red' : ACCENT}
      hints={
        busy
          ? undefined
          : `${enterConfirms ? 'enter/y' : 'y'} ${confirmLabel} · esc cancel`
      }
    >
      {typeof message === 'string' ? <Text>{message}</Text> : message}
      {detail ? (
        <box marginTop={1}>
          <Text dim>{detail}</Text>
        </box>
      ) : null}
      {busy ? (
        <box marginTop={1}>
          <Loading label={busyLabel} />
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

export interface ListItem<T> {
  key: string
  label: string
  detail?: string
  value: T
  dim?: boolean
  /** Non-selectable section divider row; cursor skips over it. */
  separator?: boolean
}

function nearestSelectable<T>(items: ListItem<T>[], from: number, dir: 1 | -1) {
  const n = items.length
  if (!n) return 0
  const start = Math.max(0, Math.min(n - 1, from))
  for (let i = start; i >= 0 && i < n; i += dir) {
    if (!items[i]!.separator) return i
  }
  for (let i = start; i >= 0 && i < n; i -= dir) {
    if (!items[i]!.separator) return i
  }
  return 0
}

export function SelectList<T>({
  items,
  onSelect,
  height,
  isActive = true,
  empty = 'Nothing here yet.',
  onKey,
  initialIndex = 0,
  onHighlight,
}: {
  items: ListItem<T>[]
  onSelect: (item: ListItem<T>) => void
  /** Other keys pressed while an item is highlighted */
  onKey?: (input: string, item: ListItem<T>) => void
  height: number
  isActive?: boolean
  empty?: string
  /** Where the cursor starts. Remount the list (change its key) to move it. */
  initialIndex?: number
  onHighlight?: (index: number) => void
}) {
  const screenActive = useScreenActive()
  const [index, setIndex] = useState(() =>
    nearestSelectable(items, initialIndex, 1),
  )
  const max = items.length - 1
  const move = (to: number, dir: 1 | -1 = to < index ? -1 : 1) =>
    setIndex(nearestSelectable(items, to, dir))

  useEffect(() => onHighlight?.(index), [index])

  useEffect(() => {
    if (!items.length) return
    if (index > max || index < 0 || items[index]?.separator) {
      setIndex(nearestSelectable(items, index, 1))
    }
  }, [index, max, items])

  useKeys(
    (input, key) => {
      // Shift+↑↓ is left for the screen, e.g. to reorder.
      if (key.shift && (key.upArrow || key.downArrow)) return
      const current = items[index]
      if (key.upArrow || input === 'k') move(index - 1, -1)
      else if (key.downArrow || input === 'j') move(index + 1, 1)
      else if (key.pageUp) move(index - height, -1)
      else if (key.pageDown) move(index + height, 1)
      else if (key.home || input === 'g') move(0, 1)
      else if (key.end || input === 'G') move(max, -1)
      else if (key.return && current && !current.separator) onSelect(current)
      else if (onKey && input && current && !current.separator) {
        onKey(input, current)
      }
    },
    { isActive },
  )

  if (!items.some((item) => !item.separator)) return <Text dim>{empty}</Text>

  const mouse = isActive && screenActive
  const rows = Math.min(height, items.length)
  const start = Math.max(
    0,
    Math.min(index - Math.floor(rows / 2), items.length - rows),
  )
  const visible = items.slice(start, start + rows)
  const selectableTotal = items.filter((item) => !item.separator).length
  const selectablePos = items
    .slice(0, index + 1)
    .filter((item) => !item.separator).length

  return (
    <box
      onMouseScroll={(e: MouseEvent) => {
        if (!mouse || !e.scroll) return
        if (e.scroll.direction === 'up') move(index - 1, -1)
        else if (e.scroll.direction === 'down') move(index + 1, 1)
      }}
    >
      {visible.map((item, i) => {
        const at = start + i
        if (item.separator) {
          return (
            <box key={item.key} flexDirection="row">
              <Text fg={MUTED}>
                {item.label ? `  ── ${item.label} ──` : '  ────────'}
              </Text>
            </box>
          )
        }
        const selected = at === index
        return (
          <box
            key={item.key}
            flexDirection="row"
            gap={1}
            onMouseDown={() => {
              if (!mouse) return
              // A click highlights; clicking the highlighted item opens it.
              if (selected) onSelect(item)
              else setIndex(at)
            }}
          >
            <Text fg={ACCENT}>{selected ? '›' : ' '}</Text>
            <box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text
                truncate
                bold={selected}
                dim={item.dim && !selected}
                fg={selected ? ACCENT : undefined}
              >
                {item.label}
              </Text>
            </box>
            {item.detail ? (
              // Capped and cut off, so a long detail can't wrap or push the
              // label out of the row.
              <box flexShrink={0} maxWidth="60%">
                <Text truncate fg={MUTED}>
                  {item.detail}
                </Text>
              </box>
            ) : null}
          </box>
        )
      })}
      {items.length > rows ? (
        <Text fg={MUTED}>
          {'  '}
          {selectablePos}/{selectableTotal}
        </Text>
      ) : null}
    </box>
  )
}

/** A one-line text input. */
export function TextInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  focus,
  mask,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit?: () => void
  placeholder?: string
  focus: boolean
  /** Shown in place of each character, for secrets. */
  mask?: string
}) {
  const renderer = useRenderer()
  const fg = renderer.themeMode === 'light' ? '#18181b' : '#ffffff'
  useCaptureKeys(focus)
  if (mask) {
    return (
      <MaskedInput
        value={value}
        onChange={onChange}
        onSubmit={onSubmit}
        placeholder={placeholder}
        focus={focus}
        mask={mask}
      />
    )
  }
  return (
    <input
      value={value}
      placeholder={placeholder}
      focused={focus}
      flexGrow={1}
      flexShrink={1}
      minWidth={0}
      textColor={MUTED}
      focusedTextColor={fg}
      placeholderColor={MUTED}
      cursorColor={ACCENT}
      // The default keeps the cursor clear of the edge by scrolling, which
      // hides the start of text that would fit.
      scrollMargin={0}
      onInput={onChange}
      onSubmit={() => onSubmit?.()}
    />
  )
}

const WRAP_KEYS: KeyBinding[] = [
  { name: 'return', action: 'submit' },
  { name: 'kpenter', action: 'submit' },
  { name: 'linefeed', action: 'submit' },
]

const MULTILINE_KEYS: KeyBinding[] = [
  { name: 'return', ctrl: true, action: 'submit' },
  { name: 'kpenter', ctrl: true, action: 'submit' },
]

/**
 * A wrapping text area. When `allowNewlines` is false, it wraps long
 * single-paragraph text while Enter submits; when true, Enter inserts a
 * newline and Ctrl+S / Alt+Enter submits.
 */
export function TextArea({
  value,
  onChange,
  onSubmit,
  placeholder,
  focus,
  allowNewlines = true,
  minHeight = allowNewlines ? 3 : 1,
  maxHeight = allowNewlines ? 10 : 4,
  textareaRef,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit?: () => void
  placeholder?: string
  focus: boolean
  allowNewlines?: boolean
  minHeight?: number
  maxHeight?: number
  textareaRef?: (el: TextareaRenderable | null) => void
}) {
  const renderer = useRenderer()
  const fg = renderer.themeMode === 'light' ? '#18181b' : '#ffffff'
  const innerRef = useRef<TextareaRenderable | null>(null)
  useCaptureKeys(focus)

  useEffect(() => {
    innerRef.current?.gotoBufferEnd()
  }, [])

  useEffect(() => {
    const el = innerRef.current
    if (el && el.plainText !== value) {
      el.setText(value)
      el.gotoBufferEnd()
    }
  }, [value])

  const setRef = (el: TextareaRenderable | null) => {
    innerRef.current = el
    textareaRef?.(el)
  }

  return (
    <textarea
      ref={setRef}
      initialValue={value}
      placeholder={placeholder}
      focused={focus}
      flexGrow={1}
      flexShrink={1}
      minWidth={0}
      minHeight={minHeight}
      maxHeight={maxHeight}
      wrapMode="word"
      textColor={MUTED}
      focusedTextColor={fg}
      placeholderColor={MUTED}
      cursorColor={ACCENT}
      keyBindings={allowNewlines ? MULTILINE_KEYS : WRAP_KEYS}
      onContentChange={() => {
        const el = innerRef.current
        if (!el) return
        let next = el.plainText
        if (!allowNewlines && /[\r\n]/.test(next)) {
          next = next.replace(/[\r\n]+/g, ' ')
          el.replaceText(next)
        }
        onChange(next)
      }}
      onSubmit={() => onSubmit?.()}
    />
  )
}

/** OpenTUI's input has no mask, so secrets get this simpler one. */
function MaskedInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  focus,
  mask,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit?: () => void
  placeholder?: string
  focus: boolean
  mask: string
}) {
  const active = useScreenActive() && focus
  useKeys(
    (input, key) => {
      if (key.return) onSubmit?.()
      else if (key.backspace || key.delete) onChange(value.slice(0, -1))
      else if (input) onChange(value + input)
    },
    { isActive: focus },
  )
  usePaste((e) => {
    if (active) onChange(value + new TextDecoder().decode(e.bytes).trim())
  })
  return (
    <box flexGrow={1} flexShrink={1} minWidth={0}>
      <Text truncate>
        {value ? (
          mask.repeat(value.length)
        ) : focus ? null : (
          <Text fg={MUTED}>{placeholder}</Text>
        )}
        {focus ? <Text bg={ACCENT}> </Text> : null}
      </Text>
    </box>
  )
}

export interface FormField {
  key: string
  label: string
  placeholder?: string
  mask?: boolean
  /** A fixed set of values, picked with ←→ instead of typed. */
  options?: readonly string[]
  /** Wraps long single-paragraph text across lines; Enter still submits/moves on. */
  wrap?: boolean
  /** Multi-paragraph text area: wraps across lines, Enter inserts a newline, Ctrl+S saves. */
  multiline?: boolean
}

/** Contextual hints for the currently focused field in a Form. */
export function formHints(fields: FormField[], focus = 0) {
  const field = fields[focus]
  const parts: string[] = []
  if (fields.length > 1) parts.push('tab field')
  if (field?.options) parts.push('←→ choose')
  if (field?.multiline) {
    parts.push('enter newline', 'ctrl+s save')
  } else {
    parts.push(
      fields.length > 1 && focus < fields.length - 1
        ? 'enter next'
        : 'enter save',
    )
  }
  parts.push('esc cancel')
  return parts.join(' · ')
}

export function Form({
  fields,
  values,
  onChange,
  onSubmit,
  onCancel,
  onFocusChange,
  isActive = true,
}: {
  fields: FormField[]
  values: Record<string, string>
  onChange: (values: Record<string, string>) => void
  onSubmit: () => void
  onCancel: () => void
  onFocusChange?: (index: number) => void
  isActive?: boolean
}) {
  const screenActive = useScreenActive()
  isActive = isActive && screenActive
  useCaptureKeys(isActive)
  const { height: termHeight } = useTerminalDimensions()
  const [focus, setFocus] = useState(0)
  const textareas = useRef<(TextareaRenderable | null)[]>([])
  const width = Math.max(...fields.map((f) => f.label.length)) + 2
  const hasMultiline = fields.some((f) => f.multiline)
  const multilineMax = Math.max(
    4,
    termHeight - TOP_BAR_ROWS - 7 - Math.max(0, fields.length - 1),
  )

  const focused = fields[focus]

  useEffect(() => {
    onFocusChange?.(focus)
  }, [focus, onFocusChange])

  useKeyboard((e) => {
    if (!isActive) return
    if (e.ctrl && e.name === 's') onSubmit()
  })

  useKeys(
    (_, key) => {
      if (key.escape) {
        onCancel()
        return
      }
      if (key.tab && key.shift) {
        setFocus((f) => Math.max(0, f - 1))
        return
      }
      if (key.tab) {
        setFocus((f) => Math.min(fields.length - 1, f + 1))
        return
      }
      const ta = textareas.current[focus]
      if (key.upArrow) {
        if (!ta || ta.visualCursor.visualRow + ta.scrollY === 0) {
          setFocus((f) => Math.max(0, f - 1))
        }
        return
      }
      if (key.downArrow) {
        if (
          !ta ||
          ta.visualCursor.visualRow + ta.scrollY >= ta.virtualLineCount - 1
        ) {
          setFocus((f) => Math.min(fields.length - 1, f + 1))
        }
        return
      }
      if (focused?.options && (key.leftArrow || key.rightArrow)) {
        const { options } = focused
        const at = options.indexOf(values[focused.key] ?? '')
        const next =
          (Math.max(0, at) + (key.rightArrow ? 1 : -1) + options.length) %
          options.length
        onChange({ ...values, [focused.key]: options[next]! })
      } else if (focused?.options && key.return) {
        if (focus === fields.length - 1) onSubmit()
        else setFocus(focus + 1)
      }
    },
    { isActive },
  )

  return (
    <box flexGrow={1} minWidth={0} gap={hasMultiline ? 1 : 0}>
      {fields.map((field, i) => {
        const on = isActive && i === focus
        const isArea = Boolean(field.multiline || field.wrap)
        return (
          <box
            key={field.key}
            flexDirection="row"
            minWidth={0}
            onMouseDown={() => isActive && setFocus(i)}
          >
            <box width={width} flexShrink={0}>
              <Text fg={i === focus ? ACCENT : undefined} bold={i === focus}>
                {field.label}
              </Text>
            </box>
            {field.options ? (
              <Text>
                <Text dim={!on}>‹ </Text>
                <Text fg={on ? ACCENT : undefined}>
                  {values[field.key] || field.options[0]}
                </Text>
                <Text dim={!on}> ›</Text>
              </Text>
            ) : isArea ? (
              <box
                flexGrow={1}
                flexShrink={1}
                minWidth={0}
                border={field.multiline ? ['left'] : undefined}
                borderColor={
                  field.multiline ? (on ? ACCENT : MUTED) : undefined
                }
                paddingLeft={field.multiline ? 1 : 0}
              >
                <TextArea
                  value={values[field.key] ?? ''}
                  placeholder={field.placeholder}
                  focus={on}
                  allowNewlines={Boolean(field.multiline)}
                  minHeight={field.multiline ? 3 : 1}
                  maxHeight={field.multiline ? multilineMax : 4}
                  textareaRef={(el) => {
                    textareas.current[i] = el
                  }}
                  onChange={(v) => onChange({ ...values, [field.key]: v })}
                  onSubmit={() =>
                    field.multiline || i === fields.length - 1
                      ? onSubmit()
                      : setFocus(i + 1)
                  }
                />
              </box>
            ) : (
              <TextInput
                value={values[field.key] ?? ''}
                placeholder={field.placeholder}
                mask={field.mask ? '•' : undefined}
                focus={on}
                onChange={(v) => onChange({ ...values, [field.key]: v })}
                onSubmit={() =>
                  i === fields.length - 1 ? onSubmit() : setFocus(i + 1)
                }
              />
            )}
          </box>
        )
      })}
    </box>
  )
}

export function Confirm({
  message,
  onYes,
  onNo,
}: {
  message: string
  onYes: () => void
  onNo: () => void
}) {
  useCaptureKeys()
  useKeys((input, key) => {
    if (input === 'y' || input === 'Y') onYes()
    else if (input === 'n' || input === 'N' || key.escape || key.return) onNo()
  })
  return (
    <Text>
      <Text fg="yellow">{message}</Text> <Text fg={MUTED}>(y/N)</Text>
    </Text>
  )
}

const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

export function Loading({ label = 'Loading' }: { label?: string }) {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setFrame((f) => (f + 1) % SPINNER.length), 80)
    return () => clearInterval(id)
  }, [])
  return (
    <Text>
      <Text fg={ACCENT}>{SPINNER[frame]}</Text> {label}
    </Text>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  return <Text fg="red">✗ {children}</Text>
}

export function ProgressBar({
  label,
  done,
  total,
  unit,
}: {
  label: string
  done: number
  total: number
  unit?: '%'
}) {
  const width = 30
  const ratio = total ? Math.min(1, done / total) : 0
  const filled = Math.round(ratio * width)
  return (
    <Text>
      <Text fg={ACCENT}>{'█'.repeat(filled)}</Text>
      <Text fg={MUTED}>{'░'.repeat(width - filled)}</Text> {label}{' '}
      <Text fg={MUTED}>{unit === '%' ? `${done}%` : `${done}/${total}`}</Text>
    </Text>
  )
}

export function TaskView({ task }: { task: TaskState }) {
  const current = task.steps.findLastIndex((s) => s.kind === 'step')
  const shown = task.steps
    .map((step, i) => ({ step, i }))
    .filter(({ step, i }) => step.kind === 'step' || i >= task.steps.length - 3)
  return (
    <box>
      {shown.map(({ step, i }) => {
        const last = i === current
        if (step.kind === 'warn') {
          return (
            <Text key={i} fg="yellow">
              ! {step.text}
            </Text>
          )
        }
        if (last && task.status === 'running') {
          return <Loading key={i} label={step.text} />
        }
        return (
          <Text key={i}>
            <Text fg={last && task.status === 'error' ? 'red' : 'green'}>
              {last && task.status === 'error' ? '✗' : '✓'}
            </Text>{' '}
            {step.text}
          </Text>
        )
      })}
      {task.progress ? <ProgressBar {...task.progress} /> : null}
      {task.error ? <ErrorText>{task.error}</ErrorText> : null}
    </box>
  )
}
