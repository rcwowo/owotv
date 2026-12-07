import { expect, test } from 'bun:test'
import {
  cardDisplayOf,
  defaultSiteSettings,
  siteSettingsBody,
  fillText,
  parseStoredSetting,
  sectionTitle,
  siteSettings,
  siteSettingsPatch,
} from './site'

test('the defaults are valid settings', () => {
  expect(siteSettings.parse(defaultSiteSettings)).toEqual(defaultSiteSettings)
})

test('stored objects are laid over their defaults', () => {
  expect(parseStoredSetting('logo', { badge: '' })).toEqual({
    ...defaultSiteSettings.logo,
    badge: '',
  })
})

test('invalid stored values fall back instead of throwing', () => {
  expect(parseStoredSetting('name', '')).toBeUndefined()
  expect(parseStoredSetting('home', [{ type: 'nope' }])).toBeUndefined()
  expect(parseStoredSetting('favicon', null)).toBeNull()
})

test('images take URLs or site paths, not other schemes', () => {
  const ok = (favicon: string) =>
    siteSettingsPatch.safeParse({ favicon }).success
  expect(ok('https://example.com/a.png')).toBe(true)
  expect(ok('/api/site/assets/0123456789abcdef.png')).toBe(true)
  expect(ok('javascript:alert(1)')).toBe(false)
  expect(ok('//evil.example/a.png')).toBe(false)
  expect(ok('/\\evil.example/a.png')).toBe(false)
  expect(ok('data:image/png;base64,AAAA')).toBe(false)
  expect(ok('https://example.com:bad/logo.png')).toBe(false)
})

test('footer links allow mailto but not javascript', () => {
  const ok = (href: string) =>
    siteSettingsPatch.safeParse({
      footer: { ...defaultSiteSettings.footer, links: [{ label: 'x', href }] },
    }).success
  expect(ok('mailto:me@example.com')).toBe(true)
  expect(ok('/rss.xml')).toBe(true)
  expect(ok('javascript:alert(1)')).toBe(false)
})

test('fillText fills the name and year', () => {
  const now = new Date('2026-06-01T00:00:00Z')
  expect(fillText('© {year} {name}. {other}', { name: 'tv' }, now)).toBe(
    '© 2026 tv. {other}',
  )
})

test('section titles fall back to the default for their type', () => {
  expect(sectionTitle({ type: 'vods' })).toBe('Latest VODs')
  expect(sectionTitle({ type: 'vods', title: 'Newest' })).toBe('Newest')
  expect(sectionTitle({ type: 'text', body: 'hi' })).toBe('')
})

test('card sections fill in their display defaults', () => {
  expect(cardDisplayOf({ type: 'vods' })).toEqual({
    layout: 'row',
    size: 'medium',
    rows: 2,
    limit: 12,
  })
  expect(cardDisplayOf({ type: 'continue' }).limit).toBe(12)
  expect(cardDisplayOf({ type: 'games', layout: 'grid' }).limit).toBe(undefined)
  expect(cardDisplayOf({ type: 'shows', layout: 'grid', rows: 1 })).toEqual({
    layout: 'grid',
    size: 'medium',
    rows: 1,
    limit: undefined,
  })
})

test('the API rejects keys that are not settings', () => {
  expect(siteSettingsBody.safeParse({ settings: { name: 'x' } }).success).toBe(
    false,
  )
  expect(siteSettingsBody.safeParse({ name: 'x' }).success).toBe(true)
})

test('text sections take a callout style', () => {
  const ok = (style: string) =>
    siteSettingsPatch.safeParse({ home: [{ type: 'text', style, body: 'x' }] })
      .success
  expect(ok('danger')).toBe(true)
  expect(ok('loud')).toBe(false)
})
