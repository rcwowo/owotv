/** Recent searches, kept in this browser only. */

const KEY = 'owotv:recent-searches'
const MAX = 6

export function readRecent(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : []
  } catch {
    return []
  }
}

function writeRecent(list: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch {
    // Storage may be unavailable (private mode); recents are a nicety.
  }
}

export function rememberSearch(query: string) {
  const q = query.trim().replace(/\s+/g, ' ')
  if (!q) return
  const lower = q.toLowerCase()
  writeRecent([q, ...readRecent().filter((r) => r.toLowerCase() !== lower)])
}

export function forgetSearch(query: string) {
  writeRecent(readRecent().filter((r) => r !== query))
}
