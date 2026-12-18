import { getSiteSettings } from '@owotv/core'
import { fillText, type SiteSettings } from '@owotv/shared'
import { db } from './data'

/**
 * The site's settings, read once per request. Saving settings through the
 * API purges every cached page, so pages never mix old and new settings.
 * The description is used in many places, so its `{name}` and `{year}` are
 * filled in here.
 */
export function getSite(locals: App.Locals): Promise<SiteSettings> {
  return (locals.site ??= getSiteSettings(db()).then((site) => ({
    ...site,
    description: fillText(site.description, site),
  })))
}

export { fillText }
