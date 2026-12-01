/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import {
  createIndex,
  editDistance,
  highlight,
  liftFilters,
  parseQuery,
  search,
  type SearchDoc,
} from './engine'

const NOW = Date.UTC(2026, 10, 17)
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 20)

const docs: SearchDoc[] = [
  {
    kind: 'channel',
    id: 'rcw',
    title: 'Riley',
    href: '/channels/rcw',
    count: 40,
    aliases: ['rcw'],
  },
  {
    kind: 'channel',
    id: 'pixel',
    title: 'PixelPanda',
    href: '/channels/pixel',
    count: 3,
    aliases: ['pixel'],
  },
  {
    kind: 'game',
    id: 'elden-ring',
    title: 'Elden Ring',
    href: '/games/elden-ring',
    count: 12,
    at: at(2024, 3, 1),
  },
  {
    kind: 'game',
    id: 'exit-8',
    title: 'The Exit 8',
    href: '/games/exit-8',
    count: 1,
    at: at(2024, 1, 1),
  },
  {
    kind: 'game',
    id: 'minecraft',
    title: 'Minecraft',
    href: '/games/minecraft',
    count: 5,
    at: at(2025, 6, 1),
  },
  {
    kind: 'game',
    id: 'pokemon',
    title: 'Pokémon Legends',
    href: '/games/pokemon',
    count: 2,
    at: at(2025, 6, 1),
  },
  {
    kind: 'month',
    id: 'march-2024',
    title: 'March 2024',
    href: '/collection/march-2024',
    count: 9,
    at: Date.UTC(2024, 2, 1),
  },
  {
    kind: 'vod',
    id: 'v1',
    title: 'Beating Malenia finally',
    href: '/watch/v1',
    at: at(2024, 3, 12),
    game: 'Elden Ring',
    gameSlug: 'elden-ring',
    channel: 'Riley',
    channelSlug: 'rcw',
  },
  {
    kind: 'vod',
    id: 'v2',
    title: 'Elden Ring blind run part 1',
    href: '/watch/v2',
    at: at(2024, 2, 20),
    game: 'Elden Ring',
    gameSlug: 'elden-ring',
    channel: 'Riley',
    channelSlug: 'rcw',
  },
  {
    kind: 'vod',
    id: 'v3',
    title: 'Cozy building stream',
    href: '/watch/v3',
    at: at(2025, 6, 4),
    game: 'Minecraft',
    gameSlug: 'minecraft',
    channel: 'PixelPanda',
    channelSlug: 'pixel',
  },
  {
    kind: 'vod',
    id: 'v4',
    title: 'Best moments of 2024',
    href: '/watch/v4',
    at: at(2025, 1, 2),
    channel: 'Riley',
    channelSlug: 'rcw',
  },
  {
    kind: 'vod',
    id: 'v5',
    title: 'Mario Kart with chat',
    href: '/watch/v5',
    at: at(2024, 3, 30),
    channel: 'PixelPanda',
    channelSlug: 'pixel',
  },
  {
    kind: 'episode',
    id: 'e1',
    title: 'Pilot',
    href: '/shows/s/1/e1',
    at: at(2023, 5, 1),
    context: 'Late Night · Season 1',
    channel: 'Riley',
    channelSlug: 'rcw',
  },
]

const index = createIndex(docs)
const ids = (q: string, opts = {}) =>
  search(index, q, { now: NOW, ...opts }).map(
    (h) => `${h.doc.kind}:${h.doc.id}`,
  )

describe('parseQuery', () => {
  test('pulls operators out of the text', () => {
    const q = parseQuery('boss game:"elden ring" channel:rcw type:vods')
    expect(q.terms).toEqual(['boss'])
    expect(q.filters).toEqual({
      game: 'elden ring',
      channel: 'rcw',
      kinds: ['vod'],
    })
  })

  test('leaves unknown or empty operators as text', () => {
    expect(parseQuery('type:banana').terms).toEqual(['type', 'banana'])
    expect(parseQuery('game:').terms).toEqual(['game'])
  })

  test('before and after are UTC bounds', () => {
    const q = parseQuery('before:2024-03 after:2023')
    expect(q.filters.before).toBe(Date.UTC(2024, 2, 1))
    expect(q.filters.after).toBe(Date.UTC(2023, 0, 1))
    expect(parseQuery('before:2024-13').filters.before).toBeUndefined()
  })
})

describe('dates in queries', () => {
  const date = (q: string) => {
    const found = parseQuery(q).date
    if (!found) return undefined
    const { words: _words, ...rest } = found
    return rest
  }

  test('recognises common forms', () => {
    expect(date('2024')).toEqual({ year: 2024 })
    expect(date('march 2024')).toEqual({ year: 2024, month: 3 })
    expect(date('mar 12')).toEqual({ month: 3, day: 12 })
    expect(date('12 march 2024')).toEqual({ year: 2024, month: 3, day: 12 })
    expect(date('march 12th, 2024')).toEqual({ year: 2024, month: 3, day: 12 })
    expect(date('2024-03-12')).toEqual({ year: 2024, month: 3, day: 12 })
    expect(date('3/12/24')).toEqual({ year: 2024, month: 3, day: 12 })
    expect(date('march')).toEqual({ month: 3 })
  })

  test('ignores things that only look like dates', () => {
    expect(date('mar')).toBeUndefined()
    expect(date('mario')).toBeUndefined()
    expect(date('1999')).toBeUndefined()
    expect(date('2024-02-30')).toBeUndefined()
    expect(date('2024-03-00')).toBeUndefined()
    expect(date('february 31 2024')).toEqual({ month: 2 })
    expect(date('31 feb')).toBeUndefined()
    expect(date('feb 29 2023')).toEqual({ year: 2023 })
    expect(date('feb 29')).toEqual({ month: 2, day: 29 })
  })
})

describe('search', () => {
  test('a game name puts the game page first', () => {
    expect(ids('elden ring')[0]).toBe('game:elden-ring')
    expect(ids('elden')[0]).toBe('game:elden-ring')
  })

  test('matches titles, games and channels together', () => {
    expect(ids('malenia')).toEqual(['vod:v1'])
    // "riley" names the channel; "elden" its game.
    expect(ids('riley elden')).toEqual(['vod:v2', 'vod:v1'])
  })

  test('every term has to match something', () => {
    expect(ids('malenia minecraft')).toEqual([])
  })

  test('tolerates typos and missing spaces', () => {
    expect(ids('minecarft')[0]).toBe('game:minecraft')
    expect(ids('minecr')[0]).toBe('game:minecraft')
    expect(ids('exit8')[0]).toBe('game:exit-8')
    expect(ids('eldenring')[0]).toBe('game:elden-ring')
  })

  test('ignores accents', () => {
    expect(ids('pokemon')).toEqual(['game:pokemon'])
  })

  test('short terms only match word starts', () => {
    expect(ids('ma')).toContain('vod:v5')
    expect(ids('ma')).toContain('vod:v1')
    expect(ids('ma')).toContain('month:march-2024')
    // "ma" sits inside "Panda" and "moments" but not at a word start.
    expect(ids('ma')).not.toContain('vod:v4')
  })

  test('a date finds what streamed on it', () => {
    const march = ids('march 2024')
    expect(march[0]).toBe('month:march-2024')
    expect(march).toContain('vod:v1')
    expect(march).toContain('vod:v5')
    expect(march).not.toContain('vod:v2')
    expect(ids('2024-03-12')).toContain('vod:v1')
    expect(ids('2024-03-12')).not.toContain('vod:v5')
  })

  test('a year also matches its words in titles', () => {
    expect(ids('2024')).toContain('vod:v4')
    expect(ids('2024')).toContain('vod:v2')
    // Games are not dated, even though they carry `at` for sorting.
    expect(ids('2024')).not.toContain('game:elden-ring')
  })

  test('a date narrows other terms', () => {
    expect(ids('elden march 2024')).toContain('vod:v1')
    expect(ids('elden march 2024')).not.toContain('vod:v2')
  })

  test('channel filter accepts slugs and names', () => {
    expect(ids('channel:pixel')).toEqual(['vod:v3', 'vod:v5', 'channel:pixel'])
    expect(ids('by:panda type:vod')).toEqual(['vod:v3', 'vod:v5'])
  })

  test('a game slug filter is exact; a name filter is loose', () => {
    const loose = createIndex([
      ...docs,
      {
        kind: 'vod',
        id: 'v6',
        title: 'Story time',
        href: '/watch/v6',
        at: at(2025, 7, 1),
        game: 'Minecraft: Story Mode',
        gameSlug: 'minecraft-story-mode',
      },
    ])
    const run = (q: string) =>
      search(loose, q, { now: NOW }).map((h) => h.doc.id)
    expect(run('game:minecraft type:vod')).toEqual(['v3'])
    expect(run('game:"minecraft story" type:vod')).toEqual(['v6'])
    expect(run('game:mine type:vod')).toEqual(['v6', 'v3'])
  })

  test('numbers are not typos of each other', () => {
    expect(ids('2025')).not.toContain('month:march-2024')
    expect(ids('2025')).not.toContain('vod:v5')
  })

  test('typos must keep the first letter', () => {
    expect(ids('linecraft')).toEqual([])
  })

  test('game filter and kind filter', () => {
    expect(ids('game:elden-ring type:vod')).toEqual(['vod:v1', 'vod:v2'])
    expect(
      ids('', { filters: { kinds: ['game'] }, sort: 'relevance' }),
    ).toHaveLength(4)
  })

  test('year and range filters skip undated kinds', () => {
    expect(ids('year:2024')).toEqual([
      'vod:v5',
      'vod:v1',
      'month:march-2024',
      'vod:v2',
    ])
    expect(ids('after:2025')).toEqual(['vod:v3', 'vod:v4'])
    expect(ids('before:2024')).toEqual(['episode:e1'])
  })

  test('sort orders', () => {
    expect(ids('elden', { sort: 'oldest' })).toEqual([
      'vod:v2',
      'game:elden-ring',
      'vod:v1',
    ])
  })

  test('channel aliases match the slug', () => {
    expect(ids('rcw')[0]).toBe('channel:rcw')
  })
})

describe('liftFilters', () => {
  test('moves operators into filters', () => {
    expect(
      liftFilters(index, 'boss game:"Elden Ring" by:RCW type:vods year:2024'),
    ).toEqual({
      text: 'boss',
      game: 'elden-ring',
      channel: 'rcw',
      type: 'vod',
      year: 2024,
    })
  })

  test('leaves what the controls cannot show', () => {
    for (const q of [
      'a game:eld',
      'a type:vod,show',
      'a after:2024',
      'a game:',
    ])
      expect(liftFilters(index, q)).toEqual({ text: q })
  })

  test('always leaves something to search for', () => {
    expect(liftFilters(index, 'game:elden-ring type:vod')).toEqual({
      text: 'game:elden-ring type:vod',
    })
  })
})

describe('highlight', () => {
  const marked = (text: string, terms: string[]) =>
    highlight(text, terms)
      .map((s) => (s.hit ? `[${s.text}]` : s.text))
      .join('')

  test('marks word starts and keeps original text', () => {
    expect(marked('Elden Ring blind run', ['elden', 'ri'])).toBe(
      '[Elden] [Ri]ng blind run',
    )
    expect(marked('Pokémon Legends', ['poke'])).toBe('[Poké]mon Legends')
  })

  test('short terms do not light up mid-word', () => {
    expect(marked('Panda ma', ['ma'])).toBe('Panda [ma]')
  })

  test('longer terms match anywhere', () => {
    expect(marked('PixelPanda', ['panda'])).toBe('Pixel[Panda]')
  })

  test('escapes nothing and handles empty input', () => {
    expect(marked('<b>', ['b'])).toBe('<[b]>')
    expect(highlight('', ['x'])).toEqual([{ text: '', hit: false }])
  })

  test('marks characters that fold to several letters', () => {
    expect(marked('ﬃx', ['f'])).toBe('[ﬃ]x')
    expect(marked('Ⅻ', ['xii'])).toBe('[Ⅻ]')
  })
})

test('editDistance handles transpositions', () => {
  expect(editDistance('minecarft', 'minecraft', 2)).toBe(1)
  expect(editDistance('abc', 'xyz', 1)).toBe(2)
})
