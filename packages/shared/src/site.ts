import { z } from 'zod'

/** Whether `v` parses as a URL, alone or against a site origin. */
const parses = (v: string) => URL.canParse(v, 'https://example.com')

/** An http(s) URL, or a path on the site itself like `/static/logo.png`. */
const imageRef = z
  .string()
  .trim()
  .max(2000)
  .refine(
    (v) =>
      (/^https?:\/\/\S+$/i.test(v) || /^\/(?![/\\])\S*$/.test(v)) && parses(v),
    'Use an http(s) URL or a path starting with /',
  )

/** Where a link goes: an http(s) or mailto: URL, or a path on the site. */
export const linkHref = z
  .string()
  .trim()
  .max(2000)
  .refine(
    (v) =>
      (/^(https?:\/\/|mailto:)\S+$/i.test(v) || /^\/(?![/\\])\S*$/.test(v)) &&
      parses(v),
    'Use an http(s) or mailto: URL, or a path starting with /',
  )

export const siteLink = z.object({
  label: z.string().trim().min(1).max(60),
  href: linkHref,
})
export type SiteLink = z.infer<typeof siteLink>

const titleField = z
  .string()
  .trim()
  .max(80)
  .optional()
  .describe('Heading. Leave it out for the default.')

export const cardLayouts = ['row', 'grid'] as const
export type CardLayout = (typeof cardLayouts)[number]
export const cardSizes = ['small', 'medium', 'large'] as const
export type CardSize = (typeof cardSizes)[number]
export const textStyles = ['default', 'notice', 'info', 'danger'] as const
export type TextStyle = (typeof textStyles)[number]

/** How a row of cards (VODs, shows, games, channels) is shown. */
const cardDisplay = {
  title: titleField,
  layout: z
    .enum(cardLayouts)
    .optional()
    .describe('`row` scrolls sideways, `grid` wraps onto rows. Default row.'),
  size: z
    .enum(cardSizes)
    .optional()
    .describe('Smaller cards fit more to a row. Default medium.'),
  rows: z
    .number()
    .int()
    .min(1)
    .max(8)
    .optional()
    .describe('Grid only: the most rows to show. Default 2.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(48)
    .optional()
    .describe('The most cards to show'),
}

export const homeSection = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hero'),
    buttonLabel: z.string().trim().min(1).max(40).optional(),
  }),
  z.object({ type: z.literal('continue'), ...cardDisplay }),
  z.object({ type: z.literal('vods'), ...cardDisplay }),
  z.object({ type: z.literal('shows'), ...cardDisplay }),
  z.object({ type: z.literal('channels'), ...cardDisplay }),
  z.object({ type: z.literal('games'), ...cardDisplay }),
  z.object({ type: z.literal('explore'), title: titleField }),
  z.object({ type: z.literal('faq'), title: titleField }),
  z.object({
    type: z.literal('text'),
    title: titleField,
    style: z
      .enum(textStyles)
      .optional()
      .describe(
        '`notice`, `info` and `danger` show the panel as a colored callout',
      ),
    body: z.string().trim().min(1).max(5000),
  }),
])
export type HomeSection = z.infer<typeof homeSection>
export type HomeSectionType = HomeSection['type']
export type CardSection = Extract<
  HomeSection,
  { type: 'continue' | 'vods' | 'shows' | 'channels' | 'games' }
>

export const faqEntry = z.object({
  question: z.string().trim().min(1).max(200),
  answer: z.string().trim().min(1).max(3000),
})
export type FaqEntry = z.infer<typeof faqEntry>

export const siteSettings = z.object({
  name: z.string().trim().min(1).max(60).describe('Shown in titles and search'),
  description: z
    .string()
    .trim()
    .max(300)
    .describe('Used for the home page and RSS feed description'),
  logo: z.object({
    image: imageRef
      .nullable()
      .describe('Header and footer logo. Without one, the name is shown.'),
    monochrome: z
      .boolean()
      .describe(
        'Tint the logo to the text color, so a one-color logo works in light and dark themes. A logo hosted on another site needs CORS headers for this.',
      ),
    badge: z
      .string()
      .trim()
      .max(8)
      .describe('Small text in the logo’s top corner. Empty for none.'),
  }),
  favicon: imageRef.nullable(),
  socialImage: imageRef
    .nullable()
    .describe('Preview image for links to pages that don’t have their own'),
  footer: z.object({
    tagline: z.string().trim().max(300).describe('Shown under the footer logo'),
    copyright: z.string().trim().max(200),
    links: z.array(siteLink).max(12),
  }),
  home: z
    .array(homeSection)
    .max(24)
    .describe('Home page sections, top to bottom'),
  faq: z.array(faqEntry).max(40),
})
export type SiteSettings = z.infer<typeof siteSettings>
export type SiteSettingKey = keyof SiteSettings

export const siteSettingKeys = Object.keys(
  siteSettings.shape,
) as SiteSettingKey[]

export const siteSettingsPatch = siteSettings
  .partial()
  .describe(
    'Only the top-level keys you send change, and each one is replaced whole',
  )
export type SiteSettingsPatch = z.infer<typeof siteSettingsPatch>

/**
 * What the API accepts. Unknown keys are an error rather than dropped, so a
 * mistyped or wrapped body can't pass as an empty one and reset everything.
 */
export const siteSettingsBody = siteSettingsPatch.strict()

export const defaultSiteSettings: SiteSettings = {
  name: 'owoTV',
  description: 'An archive of past livestreams, complete with chat replay.',
  logo: {
    image: '/static/logo-transparent.png',
    monochrome: true,
    badge: 'tv',
  },
  favicon: '/static/favicon.png',
  socialImage: '/static/twitter-card.webp',
  footer: {
    tagline: '',
    copyright: '© {year} All Rights Reserved.',
    links: [
      { label: 'Source Code', href: 'https://github.com/rcwowo/owotv' },
      { label: 'RSS', href: '/rss.xml' },
      { label: 'API', href: '/api/docs' },
    ],
  },
  home: [
    { type: 'hero' },
    { type: 'continue' },
    { type: 'vods' },
    { type: 'shows' },
    { type: 'channels' },
    { type: 'games' },
    { type: 'explore' },
    { type: 'faq' },
  ],
  faq: [
    {
      question: 'Why is this stream not archived?',
      answer:
        'Not all streams are publicly archived on {name}. Some streams may have been left out because of technical issues, personal information shown on stream, or simply because it was decided not to archive them. Most streams are archived and available.',
    },
    {
      question: 'What are shows?',
      answer:
        'Shows are curated playlists that group related streams together into seasons and episodes. They make it easy to follow a series of streams in order, like a playthrough of a game or a recurring segment.',
    },
    {
      question: 'What is chat replay?',
      answer:
        'Chat replay loads the Twitch chat messages sent during the stream and shows them in sync with the video, so you don’t miss any of the interactions that happened during the broadcast.',
    },
  ],
}

/** What each home section is, for editors. */
export const homeSectionInfo: Record<
  HomeSectionType,
  { label: string; description: string; title: string }
> = {
  hero: {
    label: 'Featured VOD',
    description: 'Large banner for the newest VOD',
    title: '',
  },
  continue: {
    label: 'Continue Watching',
    description: 'VODs the viewer stopped partway through',
    title: 'Continue Watching',
  },
  vods: {
    label: 'Latest VODs',
    description: 'The newest VODs',
    title: 'Latest VODs',
  },
  shows: {
    label: 'Shows',
    description: 'Shows, hidden when there are none',
    title: 'Featured Shows',
  },
  channels: {
    label: 'Channels',
    description: 'Channels, only shown with more than one',
    title: 'Channels',
  },
  games: {
    label: 'Games',
    description: 'The most recently played games',
    title: 'Recently Played Games',
  },
  explore: {
    label: 'Explore',
    description: 'Panel linking to VODs, shows, games and collections',
    title: 'Explore {name}',
  },
  faq: {
    label: 'FAQ',
    description: 'Panel with the frequently asked questions',
    title: 'Frequently Asked Questions',
  },
  text: {
    label: 'Text',
    description: 'Your own text, plain or as a colored notice',
    title: '',
  },
}

export const homeSectionTypes = Object.keys(
  homeSectionInfo,
) as HomeSectionType[]

/** Panels sit side by side in pairs; the other sections span the page. */
export const isPanelSection = (section: HomeSection) =>
  section.type === 'explore' ||
  section.type === 'faq' ||
  section.type === 'text'

export const isCardSection = (section: HomeSection): section is CardSection =>
  section.type === 'continue' ||
  section.type === 'vods' ||
  section.type === 'shows' ||
  section.type === 'channels' ||
  section.type === 'games'

export const DEFAULT_HERO_BUTTON = 'Watch VOD'
/** VOD, game and continue rows are capped by default; other rows show them all. */
export const DEFAULT_ROW_LIMIT = 12
export const DEFAULT_GRID_ROWS = 2

/** A card section's display, with defaults filled in. */
export function cardDisplayOf(section: CardSection) {
  return {
    layout: section.layout ?? 'row',
    size: section.size ?? 'medium',
    rows: section.rows ?? DEFAULT_GRID_ROWS,
    // Grids are already bounded by their rows.
    limit:
      section.limit ??
      ((section.layout ?? 'row') === 'row' &&
      (section.type === 'vods' ||
        section.type === 'games' ||
        section.type === 'continue')
        ? DEFAULT_ROW_LIMIT
        : undefined),
  } satisfies {
    layout: CardLayout
    size: CardSize
    rows: number
    limit?: number
  }
}

export function sectionTitle(section: HomeSection) {
  return (
    ('title' in section && section.title) || homeSectionInfo[section.type].title
  )
}

/** Fills `{name}` and `{year}` in text from the settings. */
export function fillText(
  text: string,
  site: Pick<SiteSettings, 'name'>,
  now = new Date(),
) {
  return text.replace(/\{(name|year)\}/g, (_, key: string) =>
    key === 'name' ? site.name : String(now.getFullYear()),
  )
}

/**
 * Reads one stored setting. Objects are laid over their defaults, so a field
 * added in a later version gets its default. A value that no longer fits the
 * schema falls back to the default instead of breaking the site.
 */
export function parseStoredSetting<K extends SiteSettingKey>(
  key: K,
  value: unknown,
): SiteSettings[K] | undefined {
  const fallback = defaultSiteSettings[key]
  const merged =
    isPlainObject(fallback) && isPlainObject(value)
      ? { ...(fallback as object), ...value }
      : value
  const parsed = siteSettings.shape[key].safeParse(merged)
  return parsed.success ? (parsed.data as SiteSettings[K]) : undefined
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Image types that can be uploaded for the logo, favicon and social image. */
export const siteAssetTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
} as const
export type SiteAssetExtension = keyof typeof siteAssetTypes

export const siteAssetFile =
  /^[0-9a-f]{16}\.(png|jpg|jpeg|webp|avif|gif|svg|ico)$/
export const siteAssetKey = (file: string) => `site/${file}`
export const siteAssetPath = (file: string) => `/api/site/assets/${file}`
export const MAX_SITE_ASSET_BYTES = 4 * 1024 * 1024
