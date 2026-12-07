import type { ApiClient } from '@owotv/core'
import type { KeyEvent } from '@opentui/core'
import { useKeyboard } from '@opentui/react'
import type { ApiMe } from '@owotv/shared'
import { createContext, useContext, useEffect } from 'react'
import type { CliConfig } from '../config'

export type Route =
  | { name: 'vods' }
  | { name: 'vod'; slug: string }
  | { name: 'import' }
  | { name: 'channels' }
  | { name: 'channel'; slug: string }
  | { name: 'shows' }
  | { name: 'show'; slug: string }
  | { name: 'season'; show: string; season: string }
  | { name: 'episode'; slug: string }
  | { name: 'site' }

export type Tab = 'vods' | 'shows' | 'channels' | 'settings'

export interface AppState {
  config: CliConfig
  client: ApiClient | null
  me: ApiMe | null
  meLoading: boolean
  meError?: string
  canWrite: (channel?: string) => boolean
  /** Admin for this channel: an unscoped admin, or one limited to it. */
  canManage: (channel: string) => boolean
  /** Switches to another connection and resets every tab. */
  connect: (config: CliConfig) => void
  /** Opens the instance switcher. */
  openInstances: () => void
  /** Navigation within the screen's own tab. */
  push: (route: Route) => void
  replace: (route: Route) => void
  /** Goes back a screen. Does nothing on a tab's first screen. */
  pop: () => void
  revision: number
  changed: () => void
}

export const AppContext = createContext<AppState | null>(null)

export function useApp() {
  const state = useContext(AppContext)
  if (!state) throw new Error('useApp outside AppContext')
  return state
}

export const ScreenActive = createContext(true)

export const useScreenActive = () => useContext(ScreenActive)

/** How far a screen is into its tab's stack. 0 is the tab's first screen. */
export const ScreenDepth = createContext(0)

/** How many inputs or prompts on the active screen are taking keys. */
export const KeyCaptures = createContext({ current: 0 })

/**
 * Turns off the app-wide hotkeys (tabs, instances, quit) while `active`, so
 * typing into an input or answering a prompt can't trigger them.
 */
export function useCaptureKeys(active = true) {
  const captures = useContext(KeyCaptures)
  const screen = useContext(ScreenActive)
  const on = active && screen
  useEffect(() => {
    if (!on) return
    captures.current++
    return () => {
      captures.current--
    }
  }, [on, captures])
}

export interface Key {
  upArrow: boolean
  downArrow: boolean
  leftArrow: boolean
  rightArrow: boolean
  pageUp: boolean
  pageDown: boolean
  home: boolean
  end: boolean
  return: boolean
  escape: boolean
  tab: boolean
  backspace: boolean
  delete: boolean
  ctrl: boolean
  shift: boolean
  meta: boolean
}

/** The typed character, if the key types one. */
function inputOf(e: KeyEvent) {
  if (e.ctrl || e.meta) return ''
  if (e.sequence.length === 1 && e.sequence >= ' ' && e.sequence !== '\x7f') {
    return e.sequence
  }
  // The kitty keyboard protocol reports keys without a plain sequence.
  if (e.name.length === 1) return e.shift ? e.name.toUpperCase() : e.name
  return e.name === 'space' ? ' ' : ''
}

export function toKey(e: KeyEvent): [input: string, key: Key] {
  const n = e.name
  return [
    inputOf(e),
    {
      upArrow: n === 'up',
      downArrow: n === 'down',
      leftArrow: n === 'left',
      rightArrow: n === 'right',
      pageUp: n === 'pageup',
      pageDown: n === 'pagedown',
      home: n === 'home',
      end: n === 'end',
      return: n === 'return' || n === 'enter',
      escape: n === 'escape',
      tab: n === 'tab',
      backspace: n === 'backspace',
      delete: n === 'delete',
      ctrl: e.ctrl,
      shift: e.shift,
      meta: e.meta,
    },
  ]
}

/** Key handling for the screen on top of the stack. */
export function useKeys(
  handler: (input: string, key: Key) => void,
  opts: { isActive?: boolean } = {},
) {
  const active = useContext(ScreenActive) && (opts.isActive ?? true)
  useKeyboard((e) => {
    if (active) handler(...toKey(e))
  })
}

export function useClient() {
  const { client } = useApp()
  if (!client) throw new Error('Not connected. Set the site URL in Settings.')
  return client
}
