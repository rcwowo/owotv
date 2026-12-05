import {
  siteAssetExtension,
  siteAssetFileName,
  type ApiClient,
} from '@owotv/core'
import {
  cardDisplayOf,
  defaultSiteSettings,
  homeSectionInfo,
  isCardSection,
  MAX_SITE_ASSET_BYTES,
  siteAssetFile,
  siteSettingKeys,
  siteSettings,
  type HomeSection,
  type SiteSettingKey,
  type SiteSettings,
  type SiteSettingsPatch,
} from '@owotv/shared'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

export type FieldKind = 'text' | 'image' | 'boolean'

export interface SiteField {
  /** Dotted path into the settings, like `logo.badge`. */
  path: string
  label: string
  kind: FieldKind
  help: string
}

/** The settings that are a single value, editable with `owotv site set`. */
export const siteFields: SiteField[] = [
  {
    path: 'name',
    label: 'Name',
    kind: 'text',
    help: 'Shown in titles and search',
  },
  {
    path: 'description',
    label: 'Description',
    kind: 'text',
    help: 'For the home page and RSS feed',
  },
  {
    path: 'logo.image',
    label: 'Logo',
    kind: 'image',
    help: 'Without one, the name is shown',
  },
  {
    path: 'logo.monochrome',
    label: 'Tint logo',
    kind: 'boolean',
    help: 'Paint the logo in the text color, for one-color logos. A logo hosted on another site needs CORS headers for this; uploaded ones work.',
  },
  {
    path: 'logo.badge',
    label: 'Logo badge',
    kind: 'text',
    help: 'Small text by the logo, empty for none',
  },
  {
    path: 'favicon',
    label: 'Favicon',
    kind: 'image',
    help: 'Browser tab icon',
  },
  {
    path: 'socialImage',
    label: 'Social image',
    kind: 'image',
    help: 'Link preview for pages without their own',
  },
  {
    path: 'footer.tagline',
    label: 'Footer tagline',
    kind: 'text',
    help: 'Supports [links](https://…) and **bold**',
  },
  {
    path: 'footer.copyright',
    label: 'Copyright',
    kind: 'text',
    help: '{year} is filled in',
  },
]

export const findField = (path: string) =>
  siteFields.find((f) => f.path === path)

export function getPath(site: SiteSettings, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], site)
}

/** A patch that sets one dotted path, replacing only its top-level key. */
export function patchPath(
  site: SiteSettings,
  path: string,
  value: unknown,
): SiteSettingsPatch {
  const [top, ...rest] = path.split('.') as [SiteSettingKey, ...string[]]
  if (!rest.length) return { [top]: value }
  const copy = structuredClone(site[top]) as Record<string, unknown>
  let at = copy
  for (const key of rest.slice(0, -1)) at = at[key] as Record<string, unknown>
  at[rest.at(-1)!] = value
  return { [top]: copy }
}

export function formatValue(value: unknown) {
  if (value === null || value === '') return '(none)'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value)
}

const expandHome = (path: string) =>
  path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path

const notAnImage = (file: string) =>
  `${file} isn't an image type that can be uploaded (png, jpg, webp, avif, gif, svg or ico).`

/** The absolute path `value` would be as a local file, if it isn't a URL. */
function localPath(value: string) {
  // A URL scheme, but not a Windows drive letter like `C:`.
  if (/^[a-z][a-z0-9+.-]+:/i.test(value)) return null
  return resolve(expandHome(value))
}

/** The absolute path of a local file `value` names, if it is one. */
async function localFile(value: string) {
  const path = localPath(value)
  if (!path) return null
  const info = await stat(path).catch(() => null)
  return info?.isFile() ? path : null
}

/**
 * Turns what was typed for an image into what's stored: a local file is
 * uploaded to the site, `none` or nothing clears it, and anything else is
 * kept as a URL or site path.
 */
export async function resolveImage(
  client: ApiClient,
  value: string,
): Promise<string | null> {
  const v = value.trim()
  if (!v || v.toLowerCase() === 'none') return null
  const file = await localFile(v)
  return file ? uploadFile(client, file) : v
}

/**
 * Uploads a local image. Reading it fails if it has gone since it was found,
 * so a missing file is an error, never a path saved as if it were a URL.
 */
async function uploadFile(client: ApiClient, file: string) {
  const ext = siteAssetExtension(file)
  if (!ext) throw new Error(notAnImage(file))
  const bytes = new Uint8Array(await readFile(file))
  return (await client.uploadSiteAsset(bytes, ext)).path
}

/** Turns typed text into a field's value, uploading images as needed. */
export async function parseFieldValue(
  client: ApiClient,
  field: SiteField,
  raw: string,
): Promise<unknown> {
  if (field.kind === 'image') return resolveImage(client, raw)
  if (field.kind === 'boolean') {
    const v = raw.trim().toLowerCase()
    if (['yes', 'true', 'on', '1'].includes(v)) return true
    if (['no', 'false', 'off', '0'].includes(v)) return false
    throw new Error(`${field.label} is yes or no.`)
  }
  return raw.trim()
}

/** Runs `fn` on each image in a settings object, replacing it with the result. */
async function mapImages(
  site: SiteSettingsPatch,
  fn: (value: unknown) => Promise<string | null | undefined>,
) {
  const out = structuredClone(site)
  const swap = async (value: unknown, set: (v: string | null) => void) => {
    const next = await fn(value)
    if (next !== undefined) set(next)
  }
  if (out.logo && typeof out.logo === 'object') {
    const logo = out.logo
    await swap(logo.image, (v) => (logo.image = v))
  }
  await swap(out.favicon, (v) => (out.favicon = v))
  await swap(out.socialImage, (v) => (out.socialImage = v))
  return out
}

/** Uploads any local files used as images in a settings object. */
export function uploadLocalImages(
  client: ApiClient,
  site: SiteSettingsPatch,
  onUpload?: (file: string, path: string) => void,
  /** The only files that may be uploaded, e.g. the ones the user confirmed. */
  only?: string[],
) {
  return mapImages(site, async (value) => {
    if (typeof value !== 'string') return
    const file = await localFile(value.trim())
    if (!file) {
      // A confirmed file that's gone now would otherwise be saved as if its
      // path were a path on the site.
      const confirmed = only?.find((f) => f === localPath(value.trim()))
      if (confirmed) {
        throw new Error(`${confirmed} is gone, so nothing was saved.`)
      }
      return
    }
    if (only && !only.includes(file)) {
      throw new Error(
        `${file} appeared after the files to upload were confirmed, so nothing was saved.`,
      )
    }
    const path = await uploadFile(client, file)
    onUpload?.(value.trim(), path)
    return path
  })
}

/** Every existing local file named as an image, whatever its type. */
export async function localImageFiles(site: SiteSettingsPatch) {
  const files: string[] = []
  await mapImages(site, async (value) => {
    const file = typeof value === 'string' && (await localFile(value.trim()))
    if (file) files.push(file)
    return undefined
  })
  return files
}

/**
 * Stands in a valid site path for each local image file, so the rest of a
 * settings object can be checked before anything is uploaded.
 */
export async function withLocalImagesStubbed(site: SiteSettingsPatch) {
  const files: string[] = []
  const stubbed = await mapImages(site, async (value) => {
    const file = typeof value === 'string' && (await localFile(value.trim()))
    if (!file) return
    if (!siteAssetExtension(file)) throw new Error(notAnImage(file))
    files.push(file)
    return '/local-image'
  })
  return { site: stubbed, files }
}

const assetPath = /^\/api\/site\/assets\/([^/?#]+)([?#]\S*)?$/

/**
 * Copies images uploaded to another instance, so settings exported from one
 * site work when imported into another. `source` is the exporting site's URL.
 */
export function copyUploadedImages(
  client: ApiClient,
  site: SiteSettingsPatch,
  source: string | undefined,
  onCopy: (url: string) => void,
) {
  const from = source?.replace(/\/+$/, '')
  if (!from || from === client.baseUrl) return Promise.resolve(site)
  return mapImages(site, async (value) => {
    if (typeof value !== 'string') return
    const path = value.trim()
    const [, file, suffix = ''] = assetPath.exec(path) ?? []
    // Only well-formed asset names, so nothing in the name can steer the
    // request somewhere else on the source host.
    if (!file || !siteAssetFile.test(file)) return
    const ext = siteAssetExtension(file)
    if (!ext) return
    // Only the asset itself is fetched, whatever else the path carries.
    const url = `${from}/api/site/assets/${file}`
    try {
      // Assets are served directly, so a redirect means something else,
      // like a sign-in page, is answering.
      const res = await fetch(url, { redirect: 'error' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const type = res.headers.get('content-type') ?? ''
      if (!type.startsWith('image/')) {
        throw new Error(`it isn't an image (${type || 'no content type'})`)
      }
      const bytes = await readCapped(res, MAX_SITE_ASSET_BYTES)
      // Asset names are hashes of their contents. Checking it means only the
      // exact image the file names gets copied, so a file can't point the
      // copy at some other image, like one on a private network.
      if (
        (await siteAssetFileName(bytes, ext)) !==
        file.replace(/\.jpeg$/, '.jpg')
      ) {
        throw new Error("its contents don't match its name")
      }
      const uploaded = await client.uploadSiteAsset(bytes, ext)
      onCopy(url)
      // Keeps anything after the name, like an SVG's `#view`.
      return uploaded.path + suffix
    } catch (err) {
      throw new Error(
        `Couldn't copy the image ${url}: ${(err as Error).message}. Nothing was imported. To import without copying images, remove "$schema" from the file.`,
      )
    }
  })
}

/** Reads a response body, giving up once it's larger than the site allows. */
async function readCapped(res: Response, max: number) {
  const tooBig = () => new Error(`it's larger than ${max / 1024 / 1024} MB`)
  if (Number(res.headers.get('content-length')) > max) throw tooBig()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength
    if (size > max) throw tooBig()
    chunks.push(chunk)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

/** The site a file from `owotv site export` came from, from its `$schema`. */
export function exportSource(raw: unknown): string | undefined {
  const schema = (raw as { $schema?: unknown } | null)?.$schema
  if (typeof schema !== 'string') return
  const url = URL.canParse(schema) ? new URL(schema) : null
  if (!url || !/^https?:$/.test(url.protocol) || url.search || url.hash) return
  const match = /^(.*)\/api\/site\/schema\.json$/.exec(url.pathname)
  return match ? url.origin + match[1] : undefined
}

/** The top-level keys whose value differs between two settings objects. */
export function changedKeys(
  before: SiteSettingsPatch,
  after: SiteSettingsPatch,
): SiteSettingKey[] {
  return siteSettingKeys.filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  )
}

/** Top-level keys that aren't settings, which would otherwise be dropped. */
export function unknownKeys(raw: object) {
  return Object.keys(raw).filter(
    (k) => k !== '$schema' && !(siteSettingKeys as string[]).includes(k),
  )
}

/** Formats zod issues from checking settings as readable lines. */
export function settingsIssues(raw: unknown): string[] {
  const parsed = siteSettings.safeParse(raw)
  if (parsed.success) return []
  return parsed.error.issues.map(
    (i) => `${i.path.length ? i.path.join('.') : '(file)'}: ${i.message}`,
  )
}

export function sectionLabel(section: HomeSection) {
  const info = homeSectionInfo[section.type]
  const parts = [info.label]
  if (section.type === 'hero') {
    if (section.buttonLabel) parts.push(`button “${section.buttonLabel}”`)
  } else if (section.title) parts.push(`“${section.title}”`)
  if (isCardSection(section)) {
    const { layout, size, rows } = cardDisplayOf(section)
    const shape = [
      layout === 'grid' && `grid of ${rows} row${rows === 1 ? '' : 's'}`,
      size !== 'medium' && `${size} cards`,
    ].filter(Boolean)
    if (shape.length) parts.push(shape.join(', '))
  }
  if (section.type === 'text' && section.style && section.style !== 'default')
    parts.push(section.style)
  return parts.join(' · ')
}

export { defaultSiteSettings }
