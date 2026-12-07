import { expect, test } from 'bun:test'
import { siteAssetExtension } from './site'

test('only real image extensions can be uploaded', () => {
  expect(siteAssetExtension('logo.PNG')).toBe('png')
  expect(siteAssetExtension('photo.jpeg')).toBe('jpeg')
  expect(siteAssetExtension('file.constructor')).toBeNull()
  expect(siteAssetExtension('png')).toBeNull()
  expect(siteAssetExtension('notes.txt')).toBeNull()
})
