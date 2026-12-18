import { settings, type Db } from '@owotv/db'
import {
  defaultSiteSettings,
  parseStoredSetting,
  siteAssetPath,
  siteAssetTypes,
  siteSettingKeys,
  siteSettings,
  siteSettingsPatch,
  type SiteAssetExtension,
  type SiteSettingKey,
  type SiteSettings,
  type SiteSettingsPatch,
} from '@owotv/shared'
import { eq, inArray, sql } from 'drizzle-orm'
import { sha256Hex } from './emotes'

/** The site's settings: what's stored, with defaults for the rest. */
export async function getSiteSettings(db: Db): Promise<SiteSettings> {
  const rows = await db.select().from(settings)
  const site: SiteSettings = structuredClone(defaultSiteSettings)
  for (const row of rows) {
    if (!(siteSettingKeys as string[]).includes(row.key)) continue
    const key = row.key as SiteSettingKey
    const value = parseStoredSetting(key, parseJson(row.value))
    if (value === undefined) {
      console.warn(`[site] stored "${key}" is invalid, using the default`)
    } else {
      ;(site as Record<SiteSettingKey, unknown>)[key] = value
    }
  }
  return site
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function upsert(db: Db, patch: SiteSettingsPatch) {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined)
  if (!entries.length) return null
  return db
    .insert(settings)
    .values(
      entries.map(([key, value]) => ({ key, value: JSON.stringify(value) })),
    )
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: sql`excluded.value`, updatedAt: new Date() },
    })
}

/** Replaces the keys in `raw`. Keys left out keep their current value. */
export async function updateSiteSettings(db: Db, raw: SiteSettingsPatch) {
  const query = upsert(db, siteSettingsPatch.parse(raw))
  if (query) await query
  return getSiteSettings(db)
}

/**
 * Replaces every setting. Keys left out go back to their default. Runs as
 * one batch, so a failure leaves the old settings in place.
 */
export async function replaceSiteSettings(db: Db, raw: SiteSettingsPatch) {
  const patch = siteSettingsPatch.parse(raw)
  const missing = siteSettingKeys.filter((k) => patch[k] === undefined)
  const remove = missing.length
    ? db.delete(settings).where(inArray(settings.key, missing))
    : null
  const write = upsert(db, patch)
  if (remove && write) await db.batch([remove, write])
  else if (remove) await remove
  else if (write) await write
  return getSiteSettings(db)
}

/** Puts one setting back to its default. */
export async function resetSiteSetting(db: Db, key: SiteSettingKey) {
  await db.delete(settings).where(eq(settings.key, key))
  return getSiteSettings(db)
}

export const isSiteSettingKey = (key: string): key is SiteSettingKey =>
  (siteSettingKeys as string[]).includes(key)

/** Checks a full settings object, e.g. one read from a file. */
export const parseSiteSettings = (raw: unknown) => siteSettings.parse(raw)

/** The extension for an image file name, if it's a type that can be uploaded. */
export function siteAssetExtension(name: string): SiteAssetExtension | null {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  const ext = name.slice(dot + 1).toLowerCase()
  return Object.hasOwn(siteAssetTypes, ext) ? (ext as SiteAssetExtension) : null
}

/** The content-addressed file name an uploaded image is stored under. */
export async function siteAssetFileName(
  bytes: Uint8Array<ArrayBuffer>,
  ext: SiteAssetExtension,
) {
  const hash = (await sha256Hex(bytes)).slice(0, 16)
  return `${hash}.${ext === 'jpeg' ? 'jpg' : ext}`
}

export { siteAssetPath }
