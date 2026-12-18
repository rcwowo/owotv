import { createCliRenderer } from '@opentui/core'
import {
  createRoot,
  useKeyboard,
  useRenderer,
  useTerminalDimensions,
} from '@opentui/react'
import { ApiClient, roleAllows } from '@owotv/core'
import { useCallback, useMemo, useRef, useState } from 'react'
import { loadConfig, type CliConfig } from '../config'
import { Frame, Loading, TABS, Text, TopBar } from './components'
import {
  AppContext,
  KeyCaptures,
  ScreenActive,
  ScreenDepth,
  toKey,
  useApp,
  type AppState,
  type Route,
  type Tab,
} from './context'
import { useAsync } from './hooks'
import { Channel, Channels } from './screens/channels'
import { Import } from './screens/import'
import { InstancesPopup } from './screens/instances'
import { Episode, Season, Show, Shows } from './screens/shows'
import { Site } from './screens/site'
import { Vod } from './screens/vod'
import { Vods } from './screens/vods'

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'vods':
      return <Vods />
    case 'vod':
      return <Vod slug={route.slug} />
    case 'import':
      return <Import />
    case 'channels':
      return <Channels />
    case 'channel':
      return <Channel slug={route.slug} />
    case 'shows':
      return <Shows />
    case 'show':
      return <Show slug={route.slug} />
    case 'season':
      return <Season show={route.show} season={route.season} />
    case 'episode':
      return <Episode slug={route.slug} />
    case 'site':
      return <Settings />
  }
}

/** Site settings, for admins of the whole site. */
function Settings() {
  const { me, meLoading } = useApp()
  if (me?.role === 'admin' && !me.channel) return <Site />
  return (
    <Frame hints="esc back">
      {meLoading ? (
        <Loading />
      ) : (
        <Text dim>
          Site settings need an admin token that isn’t limited to one channel.
        </Text>
      )}
    </Frame>
  )
}

const tabRoots: Record<Tab, Route> = {
  vods: { name: 'vods' },
  shows: { name: 'shows' },
  channels: { name: 'channels' },
  settings: { name: 'site' },
}

interface Entry {
  id: number
  route: Route
}

let nextId = 1

const freshStacks = () =>
  Object.fromEntries(
    TABS.map(({ id }) => [id, [{ id: nextId++, route: tabRoots[id] }]]),
  ) as Record<Tab, Entry[]>

/** A tab's screens. Only the last is shown; the rest keep their state. */
function TabStack({
  tab,
  visible,
  active,
  stack,
  setStacks,
}: {
  tab: Tab
  visible: boolean
  /** Takes keys; false while the instances popup is over it. */
  active: boolean
  stack: Entry[]
  setStacks: (update: (s: Record<Tab, Entry[]>) => Record<Tab, Entry[]>) => void
}) {
  const shared = useApp()
  const nav = useMemo(() => {
    const update = (f: (stack: Entry[]) => Entry[]) =>
      setStacks((s) => ({ ...s, [tab]: f(s[tab]) }))
    return {
      push: (route: Route) => update((s) => [...s, { id: nextId++, route }]),
      replace: (route: Route) =>
        update((s) => [...s.slice(0, -1), { id: nextId++, route }]),
      pop: () => update((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    }
  }, [tab, setStacks])
  const state = useMemo(() => ({ ...shared, ...nav }), [shared, nav])

  return (
    <AppContext.Provider value={state}>
      <box visible={visible}>
        {stack.map(({ id, route }, i) => {
          const top = i === stack.length - 1
          return (
            <ScreenDepth.Provider key={id} value={i}>
              <ScreenActive.Provider value={active && top}>
                <box visible={top}>
                  <Screen route={route} />
                </box>
              </ScreenActive.Provider>
            </ScreenDepth.Provider>
          )
        })}
      </box>
    </AppContext.Provider>
  )
}

function App({ initial }: { initial: CliConfig }) {
  const renderer = useRenderer()
  const { height } = useTerminalDimensions()
  const [config, setConfig] = useState(initial)
  const [tab, setTab] = useState<Tab>('vods')
  const [stacks, setStacks] = useState(freshStacks)
  /** Tabs are loaded the first time they're opened. */
  const [opened, setOpened] = useState<Set<Tab>>(() => new Set(['vods']))
  const [instances, setInstances] = useState(!initial.url)
  const [revision, setRevision] = useState(0)
  const captures = useRef(0)

  const client = useMemo(
    () => (config.url ? new ApiClient(config.url, config.token) : null),
    [config],
  )
  const me = useAsync(
    async () => (client && config.token ? client.whoami() : null),
    // A channel rename changes the slug /me reports.
    [client, revision],
    [client],
  )

  const openTab = useCallback((next: Tab) => {
    setTab(next)
    setOpened((s) => (s.has(next) ? s : new Set(s).add(next)))
  }, [])
  const changed = useCallback(() => setRevision((n) => n + 1), [])
  const connect = useCallback(
    (next: CliConfig) => {
      setConfig(next)
      setStacks(freshStacks())
      setOpened(new Set([tab]))
      setInstances(!next.url)
    },
    [tab],
  )
  const openInstances = useCallback(() => setInstances(true), [])

  const canWrite = useCallback(
    (channel?: string) =>
      Boolean(
        me.data &&
        roleAllows(me.data.role, 'write') &&
        (!channel || !me.data.channel || me.data.channel === channel),
      ),
    [me.data],
  )
  const canManage = useCallback(
    (channel: string) =>
      Boolean(
        me.data &&
        me.data.role === 'admin' &&
        (!me.data.channel || me.data.channel === channel),
      ),
    [me.data],
  )

  useKeyboard((e) => {
    // The popup and anything being typed into take keys first.
    if (instances || captures.current > 0) return
    const [input] = toKey(e)
    if (input === 'i') setInstances(true)
    else if (input === 'q') renderer.destroy()
    else if (/^[1-9]$/.test(input) && TABS[Number(input) - 1]) {
      openTab(TABS[Number(input) - 1]!.id)
    }
  })

  const state: AppState = {
    config,
    client,
    me: me.data ?? null,
    meLoading: me.loading,
    meError: me.error,
    canWrite,
    canManage,
    connect,
    openInstances,
    push: () => {},
    replace: () => {},
    pop: () => {},
    revision,
    changed,
  }

  return (
    <AppContext.Provider value={state}>
      <KeyCaptures.Provider value={captures}>
        <box height={height}>
          <TopBar tab={tab} onTab={openTab} />
          {client ? (
            TABS.filter(({ id }) => opened.has(id)).map(({ id }) => (
              <TabStack
                key={id}
                tab={id}
                visible={id === tab}
                active={id === tab && !instances}
                stack={stacks[id]}
                setStacks={setStacks}
              />
            ))
          ) : (
            <ScreenActive.Provider value={false}>
              <Frame hints="esc back · i add instance">
                <Text dim>No instance yet.</Text>
              </Frame>
            </ScreenActive.Provider>
          )}
          {instances ? (
            <InstancesPopup onClose={() => setInstances(false)} />
          ) : null}
        </box>
      </KeyCaptures.Provider>
    </AppContext.Provider>
  )
}

export async function runTui() {
  const initial = await loadConfig()
  let destroyed!: () => void
  const done = new Promise<void>((resolve) => (destroyed = resolve))
  const renderer = await createCliRenderer({
    exitOnCtrlC: true,
    onDestroy: () => destroyed(),
  })
  // Every screen listens for keys and resizes, including those further down
  // a tab's stack, so the default limit of 10 is reached in normal use.
  renderer.keyInput.setMaxListeners(0)
  renderer.setMaxListeners(0)
  createRoot(renderer).render(<App initial={initial} />)
  await done
  await renderer.closed
  return 0
}
