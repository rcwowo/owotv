import { beforeEach, expect, test } from 'bun:test'
import type { YouTubePlayer } from '@/components/vods/chat-replay/types'
import { resolveStartTime, WatchPlayerStore } from './watch-player-store'

class FakePlayer implements YouTubePlayer {
  time = 0
  seeks: number[] = []
  destroyed = false
  applySeek = false

  getCurrentTime() {
    return this.time
  }
  getPlayerState() {
    return 0
  }
  seekTo(seconds: number) {
    this.seeks.push(seconds)
    if (this.applySeek) this.time = seconds
  }
  playVideo() {}
  destroy() {
    this.destroyed = true
  }
}

beforeEach(() => {
  Object.assign(globalThis, {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  })
})

test('resolveStartTime prefers the link, then resume, then zero', () => {
  expect(resolveStartTime(90, 400)).toBe(90)
  expect(resolveStartTime(0, 400)).toBe(0)
  expect(resolveStartTime(null, 400)).toBe(400)
  expect(resolveStartTime(null, null)).toBe(0)
})

test('begin resets the time left by the previous VOD and notifies', () => {
  const store = new WatchPlayerStore()
  const seen: number[] = []
  store.subscribeTime((t) => seen.push(t))

  store.begin('a', 500)
  store.begin('b', 0)

  expect(store.getCurrentTime()).toBe(0)
  expect(seen).toEqual([0, 500, 0])
})

test('a listener that subscribes after begin sees the start time', () => {
  const store = new WatchPlayerStore()
  store.begin('a', 120)
  const seen: number[] = []
  store.subscribeTime((t) => seen.push(t))
  expect(seen).toEqual([120])
})

test('a ready player that still reports 0 keeps the seek target', () => {
  const store = new WatchPlayerStore()
  const player = new FakePlayer()
  store.begin('a', 300)
  store.setPlayer(player)
  store.markReady()

  expect(player.seeks).toEqual([300])
  expect(store.getCurrentTime()).toBe(300)

  store.handleStateChange(2)
  expect(store.getCurrentTime()).toBe(300)

  store.handleStateChange(5)
  expect(store.getCurrentTime()).toBe(300)
})

test('the player time takes over once it reports a real time', () => {
  const store = new WatchPlayerStore()
  const player = new FakePlayer()
  const seen: number[] = []
  store.begin('a', 300)
  store.setPlayer(player)
  store.markReady()
  store.subscribeTime((t) => seen.push(t))

  player.time = 301.5
  store.handleStateChange(1)
  expect(store.getCurrentTime()).toBe(301.5)
  expect(seen.at(-1)).toBe(301.5)

  player.time = 0
  store.handleStateChange(2)
  expect(store.getCurrentTime()).toBe(0)
})

test('a seek requested before the player is ready is applied on ready', () => {
  const store = new WatchPlayerStore()
  const player = new FakePlayer()
  store.begin('a', 0)
  store.seekTo(45.9)
  expect(store.getCurrentTime()).toBe(45)

  store.setPlayer(player)
  store.markReady()
  expect(player.seeks).toEqual([45])
  expect(store.getCurrentTime()).toBe(45)
})

test('no seek is made when the VOD starts from the top', () => {
  const store = new WatchPlayerStore()
  const player = new FakePlayer()
  store.begin('a', 0)
  store.setPlayer(player)
  store.markReady()
  player.time = 2
  store.handleStateChange(1)
  expect(player.seeks).toEqual([])
  expect(store.getCurrentTime()).toBe(2)
})

test('time is only returned for the VOD that is active', () => {
  const store = new WatchPlayerStore()
  store.begin('a', 100)
  expect(store.getCurrentTimeFor('a')).toBe(100)
  expect(store.getCurrentTimeFor('b')).toBeNull()
  store.begin('b', 0)
  expect(store.getCurrentTimeFor('a')).toBeNull()
  store.destroy()
  expect(store.getCurrentTimeFor('b')).toBeNull()
})

test('beginning a new VOD destroys the old player and drops its state', () => {
  const store = new WatchPlayerStore()
  const first = new FakePlayer()
  store.begin('a', 100)
  store.setPlayer(first)
  store.markReady()
  first.time = 250
  store.handleStateChange(1)

  store.begin('b', 0)
  expect(first.destroyed).toBe(true)
  expect(store.getCurrentTime()).toBe(0)

  const second = new FakePlayer()
  store.setPlayer(second)
  store.markReady()
  expect(second.seeks).toEqual([])
  expect(store.getCurrentTime()).toBe(0)
})

test('the last time can be read before destroy resets it', () => {
  const store = new WatchPlayerStore()
  const player = new FakePlayer()
  store.begin('a', 0)
  store.setPlayer(player)
  store.markReady()
  player.time = 777
  store.handleStateChange(1)

  expect(store.getCurrentTimeFor('a')).toBe(777)
  store.destroy()
  expect(store.getCurrentTime()).toBe(0)
})
