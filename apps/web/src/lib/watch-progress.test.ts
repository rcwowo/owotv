import { expect, test } from 'bun:test'
import {
  RESUME_REWIND_S,
  resumePosition,
  withProgress,
  type WatchedVod,
} from './watch-progress'

const vod = (slug: string, durationS = 3600): WatchedVod => ({
  slug,
  title: slug,
  thumbnailUrl: '',
  durationS,
  gameName: null,
  channel: { displayName: 'Someone', avatarUrl: null },
})

test('the latest VOD watched moves to the front', () => {
  let list = withProgress([], vod('a'), 100, 1)
  list = withProgress(list, vod('b'), 200, 2)
  list = withProgress(list, vod('a'), 300, 3)
  expect(list.map((e) => [e.vod.slug, e.positionS])).toEqual([
    ['a', 300],
    ['b', 200],
  ])
})

test('a position near the start is ignored', () => {
  const list = withProgress([], vod('a'), 500, 1)
  expect(withProgress(list, vod('a'), 10, 2)).toBe(list)
})

test('a VOD watched to the end leaves the list', () => {
  const list = withProgress([], vod('a'), 500, 1)
  expect(withProgress(list, vod('a'), 3500, 2)).toEqual([])
})

test('resuming rewinds a little', () => {
  const list = withProgress([], vod('a'), 500, 1)
  expect(resumePosition(list, 'a')).toBe(500 - RESUME_REWIND_S)
  expect(resumePosition(list, 'b')).toBe(null)
})
