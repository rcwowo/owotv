/**
 * Search engine shared by the header suggestions (in the browser, over
 * `/search-index.json`) and the `/search` results page (on the server).
 *
 * It has no DOM or database dependencies so it can run in both places and be
 * unit tested. All dates are handled in UTC, matching how the rest of the
 * site groups VODs by month.
 */

export const DOC_KINDS = [
  'vod',
  'episode',
  'channel',
  'game',
  'show',
  'month',
] as const
export type DocKind = (typeof DOC_KINDS)[number]

/** One searchable thing. This is also the wire format of the index. */
export interface SearchDoc {
  kind: DocKind
  /** Slug, unique within `kind`. */
  id: string
  title: string
  href: string
  image?: string
  /** Unix milliseconds. VODs and episodes: when streamed. Months: month start. */
  at?: number
  game?: string
  gameSlug?: string
  channel?: string
  channelSlug?: string
  channelAvatar?: string
  /** Episodes: "Show · Season". */
  context?: string
  /** Channels, games, months: VOD count. Shows: episode count. */
  count?: number
  duration?: string
  /** Channels: alternative names (the slug) that should also match. */
  aliases?: string[]
}

export type SortOrder = 'relevance' | 'newest' | 'oldest'

export interface SearchFilters {
  kinds?: DocKind[]
  /** Channel slug or a fragment of its name. */
  channel?: string
  /** Game slug or a fragment of its name. */
  game?: string
  /** Exact channel slug. See `resolveFilters`. */
  channelSlug?: string
  /** Exact game slug. See `resolveFilters`. */
  gameSlug?: string
  year?: number
  /** Inclusive lower bound, unix ms. */
  after?: number
  /** Exclusive upper bound, unix ms. */
  before?: number
}

/** A date written in the query. Unset parts match anything. */
export interface DateMatch {
  year?: number
  month?: number
  day?: number
  /** The words that produced it, so a title containing them still matches. */
  words: string[]
}

export interface ParsedQuery {
  /** The query with operators removed, as typed. */
  text: string
  terms: string[]
  date?: DateMatch
  filters: SearchFilters
}

export interface SearchHit {
  doc: SearchDoc
  score: number
}

// ---------------------------------------------------------------------------
// Text folding

/** Case-folds, strips accents and applies compatibility forms. */
export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Folded text with only letters and digits, so "Exit 8" matches "exit8". */
export function compact(value: string): string {
  return fold(value).replace(/[^\p{L}\p{N}]/gu, '')
}

/** Splits folded text into word tokens. Apostrophes join ("don't" → "dont"). */
export function tokenize(value: string): string[] {
  return fold(value)
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

// ---------------------------------------------------------------------------
// Dates

export const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const

/** "mar" → 3, "march" → 3, "sept" → 9. Needs at least three letters. */
function monthNumber(word: string, allowShort: boolean): number | undefined {
  if (word.length < 3) return undefined
  const index = MONTHS.findIndex((m) =>
    allowShort ? m.startsWith(word) : m === word,
  )
  return index === -1 ? undefined : index + 1
}

const isYear = (n: number) => n >= 2000 && n <= 2099
const isDay = (n: number) => n >= 1 && n <= 31

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function validDate(year: number, month: number, day: number) {
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
  )
}

/**
 * Pulls the first date expression out of a token list. Understands
 * `2024`, `2024-03`, `2024-03-12`, `3/12/2024`, `march`, `march 2024`,
 * `mar 12`, `march 12 2024` and `12 march 2024`. Abbreviated month names
 * only count when a day or year sits next to them, so "mar" alone still
 * finds "Mario".
 */
export function extractDate(
  words: string[],
): { date: DateMatch; rest: string[] } | undefined {
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!

    const iso = w.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/)
    if (iso) {
      const year = Number(iso[1])
      const month = Number(iso[2])
      const day = iso[3] ? Number(iso[3]) : undefined
      if (
        isYear(year) &&
        (day !== undefined
          ? validDate(year, month, day)
          : month <= 12 && month >= 1)
      ) {
        return take(words, i, 1, { year, month, day })
      }
    }

    const us = w.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/)
    if (us) {
      const month = Number(us[1])
      const day = Number(us[2])
      const year = us[3]
        ? Number(us[3].length === 2 ? `20${us[3]}` : us[3])
        : undefined
      if (validDate(year ?? 2024, month, day) && (!year || isYear(year))) {
        return take(words, i, 1, { year, month, day })
      }
    }

    const asNumber = /^\d+$/.test(w) ? Number(w) : NaN

    // "12 march [2024]"
    if (isDay(asNumber) && words[i + 1]) {
      const month = monthNumber(words[i + 1]!, true)
      if (month) {
        const year = Number(words[i + 2])
        // Without a year, allow Feb 29 by checking against a leap year.
        if (validDate(isYear(year) ? year : 2024, month, asNumber)) {
          return isYear(year)
            ? take(words, i, 3, { year, month, day: asNumber })
            : take(words, i, 2, { month, day: asNumber })
        }
      }
    }

    const month = monthNumber(w, true)
    if (month) {
      const next = Number(words[i + 1])
      const after = Number(words[i + 2])
      // "march 12 2024", "march 12th, 2024"
      const dayWord = words[i + 1]?.match(/^(\d{1,2})(?:st|nd|rd|th)?$/)
      if (dayWord && isDay(Number(dayWord[1]))) {
        const day = Number(dayWord[1])
        if (validDate(isYear(after) ? after : 2024, month, day)) {
          return isYear(after)
            ? take(words, i, 3, { year: after, month, day })
            : take(words, i, 2, { month, day })
        }
      }
      if (isYear(next)) return take(words, i, 2, { year: next, month })
      if (monthNumber(w, false)) return take(words, i, 1, { month })
    }

    if (/^\d{4}$/.test(w) && isYear(asNumber)) {
      return take(words, i, 1, { year: asNumber })
    }
  }
  return undefined
}

function take(
  words: string[],
  start: number,
  length: number,
  parts: Omit<DateMatch, 'words'>,
) {
  const date: DateMatch = { words: words.slice(start, start + length) }
  if (parts.year !== undefined) date.year = parts.year
  if (parts.month !== undefined) date.month = parts.month
  if (parts.day !== undefined) date.day = parts.day
  return {
    date,
    rest: [...words.slice(0, start), ...words.slice(start + length)],
  }
}

/**
 * VODs, episodes and months have a date that means something to a reader.
 * Channels and games carry `at` only so they can be sorted by activity.
 */
export const isDated = (doc: SearchDoc): doc is SearchDoc & { at: number } =>
  doc.at !== undefined &&
  (doc.kind === 'vod' || doc.kind === 'episode' || doc.kind === 'month')

/** Does a dated doc fall on the date the query describes? */
export function matchesDate(doc: SearchDoc, date: DateMatch): boolean {
  if (!isDated(doc)) return false
  const d = new Date(doc.at)
  if (date.year !== undefined && d.getUTCFullYear() !== date.year) return false
  if (date.month !== undefined && d.getUTCMonth() + 1 !== date.month)
    return false
  // A month collection contains every day in it.
  if (doc.kind === 'month') return true
  if (date.day !== undefined && d.getUTCDate() !== date.day) return false
  return true
}

/**
 * The start of the period `2024`, `2024-03` or `2024-03-12` names, in UTC.
 * `after:` includes that period; `before:` stops just short of it.
 */
function parseBound(value: string): number | undefined {
  const m = value.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/)
  if (!m) return undefined
  const year = Number(m[1])
  const month = m[2] ? Number(m[2]) : 1
  const day = m[3] ? Number(m[3]) : 1
  if (!isYear(year) || !validDate(year, month, day)) return undefined
  return Date.UTC(year, month - 1, day)
}

// ---------------------------------------------------------------------------
// Query parsing

const KIND_ALIASES: Record<string, DocKind> = {
  vod: 'vod',
  vods: 'vod',
  stream: 'vod',
  streams: 'vod',
  video: 'vod',
  videos: 'vod',
  episode: 'episode',
  episodes: 'episode',
  ep: 'episode',
  channel: 'channel',
  channels: 'channel',
  streamer: 'channel',
  game: 'game',
  games: 'game',
  show: 'show',
  shows: 'show',
  series: 'show',
  month: 'month',
  months: 'month',
  collection: 'month',
  collections: 'month',
}

export function parseKind(value: string): DocKind | undefined {
  return KIND_ALIASES[fold(value)]
}

const OPERATOR =
  /(?:^|\s)(channel|game|type|in|is|year|before|after|from|by):(?:"([^"]*)"?|(\S*))/gi

/**
 * Splits a raw query into free-text terms, an optional date, and filters
 * written as `channel:`, `game:`, `type:`, `year:`, `before:` and `after:`
 * (values may be quoted: `game:"elden ring"`).
 */
export function parseQuery(raw: string): ParsedQuery {
  const filters: SearchFilters = {}
  const text = raw
    .replace(
      OPERATOR,
      (
        whole: string,
        key: string,
        quoted: string | undefined,
        bare: string | undefined,
      ) => {
        const value = (quoted ?? bare ?? '').trim()
        if (!value) return whole
        switch (key.toLowerCase()) {
          case 'channel':
          case 'by':
            filters.channel = value
            return ' '
          case 'game':
            filters.game = value
            return ' '
          case 'type':
          case 'in':
          case 'is': {
            const kinds = value
              .split(',')
              .map(parseKind)
              .filter((k): k is DocKind => !!k)
            if (!kinds.length) return whole
            filters.kinds = [...new Set(kinds)]
            return ' '
          }
          case 'year': {
            const year = Number(value)
            if (!isYear(year)) return whole
            filters.year = year
            return ' '
          }
          case 'before': {
            const bound = parseBound(value)
            if (bound === undefined) return whole
            filters.before = bound
            return ' '
          }
          case 'after':
          case 'from': {
            const bound = parseBound(value)
            if (bound === undefined) return whole
            filters.after = bound
            return ' '
          }
        }
        return whole
      },
    )
    .replace(/\s+/g, ' ')
    .trim()

  const words = tokenizeQuery(text)
  const found = extractDate(words)
  const parsed: ParsedQuery = {
    text,
    terms: found ? found.rest : words,
    filters,
  }
  if (found) parsed.date = found.date
  return parsed
}

/** Like `tokenize`, but keeps `2024-03-12` and `3/12/2024` whole. */
function tokenizeQuery(value: string): string[] {
  return fold(value)
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}/-]+/u)
    .flatMap((word) =>
      /^\d{4}-\d{1,2}(-\d{1,2})?$/.test(word) ||
      /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(word)
        ? [word]
        : word.split(/[/-]+/),
    )
    .map((word) => word.replace(/,$/, ''))
    .filter(Boolean)
}

export function hasQuery(parsed: ParsedQuery): boolean {
  return parsed.terms.length > 0 || !!parsed.date
}

// ---------------------------------------------------------------------------
// Index

interface Field {
  weight: number
  tokens: string[]
  compact: string
}

interface PreparedDoc {
  doc: SearchDoc
  fields: Field[]
  /** Tokens of the title, for coverage scoring. */
  titleTokens: string[]
  titleFolded: string
  titleCompact: string
}

export interface SearchIndex {
  docs: PreparedDoc[]
  slugs: Record<'channel' | 'game', Set<string>>
}

function field(weight: number, ...values: (string | undefined)[]): Field[] {
  const text = values.filter(Boolean).join(' ')
  if (!text) return []
  return [
    { weight, tokens: [...new Set(tokenize(text))], compact: compact(text) },
  ]
}

function monthWords(at: number | undefined) {
  if (at === undefined) return undefined
  const d = new Date(at)
  const name = MONTHS[d.getUTCMonth()]!
  return `${name} ${name.slice(0, 3)} ${d.getUTCFullYear()}`
}

function fieldsFor(doc: SearchDoc): Field[] {
  switch (doc.kind) {
    case 'vod':
      return [
        ...field(1, doc.title),
        ...field(0.75, doc.game),
        ...field(0.65, doc.channel, doc.channelSlug),
      ]
    case 'episode':
      return [
        ...field(1, doc.title),
        ...field(0.7, doc.context),
        ...field(0.55, doc.channel, doc.channelSlug),
      ]
    case 'channel':
      return [...field(1, doc.title), ...field(0.95, ...(doc.aliases ?? []))]
    case 'game':
      return field(1, doc.title)
    case 'show':
      return [...field(1, doc.title), ...field(0.5, doc.channel)]
    case 'month':
      return field(1, doc.title, monthWords(doc.at))
  }
}

export function createIndex(docs: SearchDoc[]): SearchIndex {
  const slugs = { channel: new Set<string>(), game: new Set<string>() }
  for (const doc of docs) {
    if (doc.kind === 'channel' || doc.kind === 'game')
      slugs[doc.kind].add(doc.id)
  }
  return {
    slugs,
    docs: docs.map((doc) => ({
      doc,
      fields: fieldsFor(doc),
      titleTokens: tokenize(doc.title),
      titleFolded: fold(doc.title),
      titleCompact: compact(doc.title),
    })),
  }
}

// ---------------------------------------------------------------------------
// Matching

/** Optimal string alignment distance, capped: returns `max + 1` past it. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2]! + 1)
      }
      row.push(v)
      rowMin = Math.min(rowMin, v)
    }
    if (rowMin > max) return max + 1
    prev2 = prev
    prev = row
  }
  return prev[b.length]!
}

/** Numbers get no slack: "2025" is not a misspelt "2024". */
const typoBudget = (term: string) =>
  /^\p{N}+$/u.test(term) ? 0 : term.length >= 8 ? 2 : term.length >= 4 ? 1 : 0

/** How well one query term matches one token, from 0 (not at all) to 1. */
export function termQuality(term: string, token: string): number {
  if (token === term) return 1
  if (token.startsWith(term)) return 0.7 + 0.25 * (term.length / token.length)
  if (term.length >= 3 && token.includes(term)) return 0.45

  // Typos: allow a small edit distance, but trust the first letter, which
  // people rarely get wrong. Keeps "hollo" from matching "followed".
  const budget = typoBudget(term)
  if (budget === 0 || token[0] !== term[0]) return 0
  if (editDistance(term, token, budget) <= budget) return 0.4
  // Still typing: "minecarf" → "minecraft".
  if (
    token.length > term.length &&
    editDistance(term, token.slice(0, term.length), budget) <= budget
  ) {
    return 0.32
  }
  return 0
}

function fieldQuality(term: string, termCompact: string, f: Field): number {
  let best = 0
  for (const token of f.tokens) {
    const q = termQuality(term, token)
    if (q > best) best = q
    if (best === 1) break
  }
  // Spacing differences: "exit8" → "Exit 8", "eldenring" → "Elden Ring".
  if (
    best < 0.6 &&
    termCompact.length >= 3 &&
    f.compact.includes(termCompact)
  ) {
    best = 0.6
  }
  return best * f.weight
}

/**
 * A `channel:` or `game:` value that is exactly some slug in the index
 * becomes an exact match, so `game:minecraft` leaves out "Minecraft: Story
 * Mode". Anything else stays a loose match on the name.
 */
export function resolveFilters(
  index: SearchIndex,
  filters: SearchFilters,
): SearchFilters {
  const out = { ...filters }
  if (out.channel && index.slugs.channel.has(fold(out.channel))) {
    out.channelSlug = fold(out.channel)
    delete out.channel
  }
  if (out.game && index.slugs.game.has(fold(out.game))) {
    out.gameSlug = fold(out.game)
    delete out.game
  }
  return out
}

export interface LiftedQuery {
  text: string
  type?: DocKind
  channel?: string
  game?: string
  year?: number
}

/**
 * Moves operators typed into a query out to the filters the results page has
 * controls for: `boss game:"elden ring"` becomes the text "boss" and the game
 * `elden-ring`. Anything the controls cannot show (an unknown name, several
 * types, date ranges) stays in the text, as does everything when nothing
 * else would be left to search for.
 */
export function liftFilters(index: SearchIndex, raw: string): LiftedQuery {
  const found: Omit<LiftedQuery, 'text'> = {}
  const slugFor = (kind: 'channel' | 'game', value: string) => {
    if (index.slugs[kind].has(fold(value))) return fold(value)
    const name = compact(value)
    return index.docs.find(
      (p) => p.doc.kind === kind && p.titleCompact === name,
    )?.doc.id
  }
  const text = raw
    .replace(OPERATOR, (whole: string) => {
      // Reuse the query parser for aliases and validation.
      const { filters } = parseQuery(whole)
      if (filters.channel) {
        const slug = slugFor('channel', filters.channel)
        if (!slug) return whole
        found.channel = slug
      } else if (filters.game) {
        const slug = slugFor('game', filters.game)
        if (!slug) return whole
        found.game = slug
      } else if (filters.kinds) {
        if (filters.kinds.length !== 1) return whole
        found.type = filters.kinds[0]
      } else if (filters.year) {
        found.year = filters.year
      } else {
        return whole
      }
      return ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
  return text ? { text, ...found } : { text: raw.trim() }
}

/** Whether a doc passes the filters, regardless of the query text. */
export function matchesFilters(
  doc: SearchDoc,
  filters: SearchFilters,
): boolean {
  if (filters.kinds?.length && !filters.kinds.includes(doc.kind)) return false

  if (filters.channelSlug) {
    const slug = doc.kind === 'channel' ? doc.id : doc.channelSlug
    if (slug !== filters.channelSlug) return false
  }

  if (filters.gameSlug) {
    const slug = doc.kind === 'game' ? doc.id : doc.gameSlug
    if (slug !== filters.gameSlug) return false
  }

  if (filters.channel) {
    const slug =
      doc.kind === 'channel' ? doc.id : (doc.channelSlug ?? undefined)
    const name = doc.kind === 'channel' ? doc.title : doc.channel
    if (!slug && !name) return false
    if (!matchesRef(filters.channel, slug, name)) return false
  }

  if (filters.game) {
    const slug = doc.kind === 'game' ? doc.id : doc.gameSlug
    const name = doc.kind === 'game' ? doc.title : doc.game
    if (!slug && !name) return false
    if (!matchesRef(filters.game, slug, name)) return false
  }

  if (
    filters.year !== undefined ||
    filters.after !== undefined ||
    filters.before !== undefined
  ) {
    if (!isDated(doc)) return false
    if (
      filters.year !== undefined &&
      new Date(doc.at).getUTCFullYear() !== filters.year
    )
      return false
    if (filters.after !== undefined && doc.at < filters.after) return false
    if (filters.before !== undefined && doc.at >= filters.before) return false
  }
  return true
}

/** A filter value matches a slug exactly, or the name loosely. */
function matchesRef(value: string, slug?: string, name?: string): boolean {
  const v = fold(value)
  if (slug && slug === v) return true
  const vc = compact(value)
  if (!vc) return false
  return (
    (!!slug && compact(slug) === vc) || (!!name && compact(name).includes(vc))
  )
}

const KIND_PRIOR: Record<DocKind, number> = {
  channel: 0.12,
  game: 0.1,
  show: 0.1,
  month: 0.04,
  vod: 0,
  episode: -0.03,
}

const ENTITY_KINDS: ReadonlySet<DocKind> = new Set([
  'channel',
  'game',
  'show',
  'month',
])

export const isEntity = (kind: DocKind) => ENTITY_KINDS.has(kind)

const DAY_MS = 86_400_000

function scoreDoc(
  p: PreparedDoc,
  parsed: ParsedQuery,
  phrase: string,
  phraseCompact: string,
  now: number,
): number {
  const { doc } = p
  const { terms, date } = parsed

  const dateHit = date ? matchesDate(doc, date) : false
  // A date in the query still matches its literal words in a title,
  // e.g. "2024" in "Best of 2024".
  const dateWords =
    date && !dateHit ? date.words.flatMap((w) => w.split(/[/-]/)) : []
  const allTerms = [...terms, ...dateWords]
  if (allTerms.length === 0 && !dateHit) return -1

  let sum = 0
  for (const term of allTerms) {
    const termCompact = compact(term)
    let best = 0
    for (const f of p.fields) {
      const q = fieldQuality(term, termCompact, f)
      if (q > best) best = q
    }
    if (best === 0) return -1
    sum += best
  }

  let score = allTerms.length ? sum / allTerms.length : 0
  if (dateHit) score = allTerms.length ? score * 0.85 + 0.15 : 0.8

  if (phrase) {
    if (p.titleFolded === phrase || p.titleCompact === phraseCompact)
      score += 0.6
    // A letter or two starts too many titles to mean anything.
    else if (phrase.length >= 3 && p.titleFolded.startsWith(phrase))
      score += 0.35
    else if (phrase.length >= 3 && p.titleFolded.includes(phrase)) score += 0.2
  }

  if (terms.length && p.titleTokens.length) {
    // How much of the title the query spells out. A query that names a game
    // or channel outright should put that page first; "a" should not count
    // as naming "ATLYSS".
    let covered = 0
    for (const token of p.titleTokens) {
      let best = 0
      for (const term of terms) {
        if (token === term) best = 1
        else if (token.startsWith(term))
          best = Math.max(best, term.length / token.length)
      }
      covered += best
    }
    const coverage = covered / p.titleTokens.length
    score += isEntity(doc.kind)
      ? coverage >= 1
        ? 0.45
        : coverage * coverage * 0.3
      : coverage * 0.1
  }

  if (isEntity(doc.kind)) {
    score += KIND_PRIOR[doc.kind]
    if (doc.count) score += 0.02 * Math.log10(1 + doc.count)
    if (doc.kind === 'month' && dateHit) score += 0.3
  } else {
    score += KIND_PRIOR[doc.kind]
    if (doc.at !== undefined) {
      const ageDays = Math.max(0, (now - doc.at) / DAY_MS)
      score += 0.06 * Math.exp(-ageDays / 365)
    }
  }
  return score
}

export interface SearchOptions {
  /** Extra filters on top of the ones written in the query. */
  filters?: SearchFilters
  sort?: SortOrder
  now?: number
}

/**
 * Every doc matching the query and filters, best first. With no free text
 * and no date it returns everything that passes the filters, newest first.
 */
export function search(
  index: SearchIndex,
  query: string | ParsedQuery,
  options: SearchOptions = {},
): SearchHit[] {
  const parsed = typeof query === 'string' ? parseQuery(query) : query
  const filters = resolveFilters(index, {
    ...parsed.filters,
    ...options.filters,
  })
  const now = options.now ?? Date.now()
  const phrase = fold(parsed.terms.join(' '))
  const phraseCompact = compact(phrase)
  const browsing = !hasQuery(parsed)

  const hits: SearchHit[] = []
  for (const p of index.docs) {
    if (!matchesFilters(p.doc, filters)) continue
    const score = browsing ? 0 : scoreDoc(p, parsed, phrase, phraseCompact, now)
    if (score < 0) continue
    hits.push({ doc: p.doc, score })
  }

  const sort =
    browsing && !options.sort ? 'newest' : (options.sort ?? 'relevance')
  return hits.sort(compareHits(sort))
}

function compareHits(sort: SortOrder) {
  const byDate = (a: SearchHit, b: SearchHit) =>
    (b.doc.at ?? -Infinity) - (a.doc.at ?? -Infinity)
  const byTitle = (a: SearchHit, b: SearchHit) =>
    a.doc.title.localeCompare(b.doc.title)
  switch (sort) {
    case 'newest':
      return (a: SearchHit, b: SearchHit) =>
        byDate(a, b) || b.score - a.score || byTitle(a, b)
    case 'oldest':
      return (a: SearchHit, b: SearchHit) =>
        (a.doc.at ?? Infinity) - (b.doc.at ?? Infinity) ||
        b.score - a.score ||
        byTitle(a, b)
    case 'relevance':
      return (a: SearchHit, b: SearchHit) =>
        b.score - a.score || byDate(a, b) || byTitle(a, b)
  }
}

// ---------------------------------------------------------------------------
// Highlighting

export interface Segment {
  text: string
  hit: boolean
}

/**
 * Splits `text` into runs, marking the parts that a query term matched at
 * the start of a word (or anywhere, for terms of three letters or more).
 * Matching ignores case and accents; the original text is returned.
 */
export function highlight(text: string, terms: string[]): Segment[] {
  const needles = [...new Set(terms.map(fold).filter(Boolean))]
  if (!needles.length || !text) return [{ text, hit: false }]

  // Fold character by character, remembering which original character each
  // folded one came from. One character can fold to several ("ﬃ" → "ffi").
  let folded = ''
  const start: number[] = []
  const end: number[] = []
  let offset = 0
  for (const char of text) {
    const f = char.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    for (let i = 0; i < f.length; i++) {
      start.push(offset)
      end.push(offset + char.length)
    }
    folded += f
    offset += char.length
  }

  // Mark whole original characters touched by a match.
  const marked = new Array<boolean>(text.length).fill(false)
  const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)
  for (const needle of needles) {
    let from = 0
    for (;;) {
      const at = folded.indexOf(needle, from)
      if (at === -1) break
      if (needle.length >= 3 || !isWordChar(folded[at - 1])) {
        const to = end[at + needle.length - 1]!
        for (let i = start[at]!; i < to; i++) marked[i] = true
      }
      from = at + 1
    }
  }

  const segments: Segment[] = []
  let runStart = 0
  for (let i = 1; i <= text.length; i++) {
    if (i === text.length || marked[i] !== marked[runStart]) {
      segments.push({ text: text.slice(runStart, i), hit: marked[runStart]! })
      runStart = i
    }
  }
  return segments
}

/** The words worth highlighting for a parsed query. */
export function highlightTerms(parsed: ParsedQuery): string[] {
  return [...parsed.terms, ...(parsed.date?.words ?? [])]
}

// ---------------------------------------------------------------------------
// Display helpers

const SHORT_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

export const formatShortDate = (at: number) => SHORT_DATE.format(at)

export const KIND_LABELS: Record<DocKind, { one: string; many: string }> = {
  vod: { one: 'VOD', many: 'VODs' },
  episode: { one: 'Episode', many: 'Episodes' },
  channel: { one: 'Channel', many: 'Channels' },
  game: { one: 'Game', many: 'Games' },
  show: { one: 'Show', many: 'Shows' },
  month: { one: 'Month', many: 'Months' },
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

/** The secondary line shown under a result's title. */
export function describe(doc: SearchDoc, showChannel: boolean): string {
  const parts: (string | undefined)[] = []
  switch (doc.kind) {
    case 'vod':
      parts.push(
        showChannel ? doc.channel : undefined,
        doc.game,
        doc.at !== undefined ? formatShortDate(doc.at) : undefined,
      )
      break
    case 'episode':
      parts.push(
        doc.context,
        doc.at !== undefined ? formatShortDate(doc.at) : undefined,
      )
      break
    case 'channel':
    case 'game':
    case 'month':
      parts.push(doc.count !== undefined ? plural(doc.count, 'VOD') : undefined)
      break
    case 'show':
      parts.push(
        showChannel ? doc.channel : undefined,
        doc.count !== undefined ? plural(doc.count, 'episode') : undefined,
      )
      break
  }
  return parts.filter(Boolean).join(' · ')
}
