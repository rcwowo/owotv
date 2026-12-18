/**
 * How far into each VOD this browser has watched, for "Continue Watching".
 * Kept in this browser only, newest first.
 */

const KEY = 'owotv:watch-progress'
/** More than any row can show, so a long row stays full. */
const MAX_ENTRIES = 60
/** Less than this into a VOD isn't worth remembering. */
export const MIN_POSITION_S = 30
/** This close to the end counts as watched. */
const FINISHED_REMAINING_S = 120
const FINISHED_FRACTION = 0.97
/** Resuming starts this far before where the viewer stopped. */
export const RESUME_REWIND_S = 5

/** What a card needs to show a VOD without asking the server. */
export interface WatchedVod {
  slug: string
  title: string
  thumbnailUrl: string
  durationS: number
  gameName: string | null
  channel: { displayName: string; avatarUrl: string | null }
}

export interface WatchProgress {
  vod: WatchedVod
  positionS: number
  /** Milliseconds since the epoch. */
  updatedAt: number
}

const isEntry = (v: unknown): v is WatchProgress => {
  if (typeof v !== 'object' || v === null) return false
  const e = v as WatchProgress
  return (
    typeof e.positionS === 'number' &&
    typeof e.updatedAt === 'number' &&
    typeof e.vod === 'object' &&
    e.vod !== null &&
    typeof e.vod.slug === 'string' &&
    typeof e.vod.title === 'string' &&
    typeof e.vod.thumbnailUrl === 'string' &&
    typeof e.vod.durationS === 'number' &&
    typeof e.vod.channel?.displayName === 'string'
  )
}

export function isFinished(positionS: number, durationS: number) {
  return (
    durationS > 0 &&
    (durationS - positionS <= FINISHED_REMAINING_S ||
      positionS >= durationS * FINISHED_FRACTION)
  )
}

/**
 * The list after the viewer is seen at `positionS` in `vod`. The VOD moves
 * to the front, or leaves the list once it's watched. A position too early
 * to matter leaves the list as it was.
 */
export function withProgress(
  list: WatchProgress[],
  vod: WatchedVod,
  positionS: number,
  now = Date.now(),
): WatchProgress[] {
  if (!Number.isFinite(positionS) || positionS < MIN_POSITION_S) return list
  const rest = list.filter((e) => e.vod.slug !== vod.slug)
  if (isFinished(positionS, vod.durationS)) return rest
  return [
    { vod, positionS: Math.floor(positionS), updatedAt: now },
    ...rest,
  ].slice(0, MAX_ENTRIES)
}

/** Where to pick a VOD back up, or null to start it from the top. */
export function resumePosition(list: WatchProgress[], slug: string) {
  const entry = list.find((e) => e.vod.slug === slug)
  return entry ? Math.max(0, entry.positionS - RESUME_REWIND_S) : null
}

export function readProgress(): WatchProgress[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value)
      ? value.filter(isEntry).sort((a, b) => b.updatedAt - a.updatedAt)
      : []
  } catch {
    return []
  }
}

function writeProgress(list: WatchProgress[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Storage may be unavailable (private mode); this is a nicety.
  }
}

export function saveProgress(vod: WatchedVod, positionS: number) {
  const list = readProgress()
  const next = withProgress(list, vod, positionS)
  if (next !== list) writeProgress(next)
}

export function forgetProgress(slug: string) {
  writeProgress(readProgress().filter((e) => e.vod.slug !== slug))
}
