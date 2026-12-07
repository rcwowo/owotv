import {
  cardDisplayOf,
  type CardLayout,
  type CardSection,
  type CardSize,
} from '@owotv/shared'

/** The shape of a card: 16:9 thumbnails, portrait box art, or avatars. */
export type CardKind = 'video' | 'game' | 'channel'

/** Cards per row at each breakpoint: base, sm, md, lg, xl. Never decreasing. */
export type Columns = readonly [number, number, number, number, number]

const columns: Record<CardKind, Record<CardSize, Columns>> = {
  video: {
    small: [2, 2, 3, 4, 4],
    medium: [1, 2, 2, 3, 3],
    large: [1, 1, 2, 2, 2],
  },
  game: {
    small: [4, 5, 6, 8, 9],
    medium: [3, 4, 5, 6, 7],
    large: [2, 3, 4, 5, 5],
  },
  channel: {
    small: [4, 6, 7, 9, 10],
    medium: [3, 5, 6, 7, 8],
    large: [2, 3, 4, 5, 6],
  },
}

export const DEFAULT_COLUMNS = columns.video.medium

/** The inline style that sets `--cols` for `.card-cols`. */
export const columnsStyle = (cols: Columns) =>
  (['base', 'sm', 'md', 'lg', 'xl'] as const)
    .map((bp, i) => `--cols-${bp}: ${cols[i]}`)
    .join('; ')

/**
 * Grid cards past the last row are hidden until the breakpoint where they
 * fit. Written out in full so Tailwind generates them.
 */
const hiddenBelow = [
  '',
  'max-sm:hidden',
  'max-md:hidden',
  'max-lg:hidden',
  'max-xl:hidden',
]

const kindOf = (section: CardSection): CardKind =>
  section.type === 'games'
    ? 'game'
    : section.type === 'channels'
      ? 'channel'
      : 'video'

export interface CardLayoutInfo {
  layout: CardLayout
  cols: Columns
  /** How many cards to render. Grids may hide some on small screens. */
  count: number
  itemClass: (index: number) => string
}

/** How a home page card section is laid out. */
export function cardLayout(section: CardSection): CardLayoutInfo {
  const { layout, size, rows, limit } = cardDisplayOf(section)
  const cols = columns[kindOf(section)][size]
  const fits = layout === 'grid' ? rows * cols[4] : Infinity
  return {
    layout,
    cols,
    count: Math.min(limit ?? Infinity, fits),
    itemClass: (i) =>
      layout === 'row'
        ? 'content-row-card'
        : (hiddenBelow[cols.findIndex((c) => i < c * rows)] ?? 'hidden'),
  }
}
