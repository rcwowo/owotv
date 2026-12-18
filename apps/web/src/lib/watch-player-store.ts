import type { YouTubePlayer } from '@/components/vods/chat-replay/types'

type TimeListener = (time: number) => void
type ReadyListener = () => void

const YT_PLAYING = 1

export function resolveStartTime(
  urlTime: number | null,
  resumeAt: number | null,
): number {
  const time = urlTime !== null ? urlTime : (resumeAt ?? 0)
  return Number.isFinite(time) && time > 0 ? Math.floor(time) : 0
}

export class WatchPlayerStore {
  private player: YouTubePlayer | null = null
  private vodKey: string | null = null
  private currentTime = 0
  private timeListeners = new Set<TimeListener>()
  private readyListeners = new Set<ReadyListener>()
  private heldSeek: number | null = null
  private rafId: number | null = null
  private isReady = false
  private isPlaying = false

  getCurrentTime(): number {
    if (this.player && this.isReady) {
      const time = this.readPlayerTime()
      if (time !== null) return time
    }
    return this.currentTime
  }

  getCurrentTimeFor(vodKey: string): number | null {
    if (this.vodKey !== vodKey) return null
    return this.getCurrentTime()
  }

  begin(vodKey: string, startAt: number): void {
    this.teardownPlayer()
    this.vodKey = vodKey
    const start = Number.isFinite(startAt)
      ? Math.max(0, Math.floor(startAt))
      : 0
    this.currentTime = start
    this.heldSeek = start > 0 ? start : null
    this.notifyTime()
  }

  setPlayer(player: YouTubePlayer): void {
    this.player = player
  }

  markReady(): void {
    this.isReady = true

    if (this.heldSeek !== null) {
      this.applySeek(this.heldSeek)
    }

    this.readyListeners.forEach((listener) => listener())
    this.syncTimeFromPlayer()
  }

  handleStateChange(state: number): void {
    this.isPlaying = state === YT_PLAYING
    if (this.isPlaying) {
      this.startTimePolling()
    } else {
      this.stopTimePolling()
    }
    this.syncTimeFromPlayer()
  }

  seekTo(seconds: number): void {
    const clamped = Math.max(0, Math.floor(seconds))
    this.currentTime = clamped
    this.heldSeek = clamped > 0 ? clamped : null
    this.notifyTime()

    if (!this.player || !this.isReady) return

    this.applySeek(clamped)
  }

  subscribeTime(listener: TimeListener): () => void {
    this.timeListeners.add(listener)
    listener(this.getCurrentTime())
    return () => {
      this.timeListeners.delete(listener)
    }
  }

  subscribeReady(listener: ReadyListener): () => void {
    this.readyListeners.add(listener)
    if (this.isReady) {
      listener()
    }
    return () => {
      this.readyListeners.delete(listener)
    }
  }

  destroy(): void {
    this.teardownPlayer()
    this.vodKey = null
    this.currentTime = 0
    this.notifyTime()
  }

  private teardownPlayer(): void {
    this.stopTimePolling()
    this.isReady = false
    this.isPlaying = false
    this.heldSeek = null

    if (this.player) {
      try {
        this.player.destroy()
      } catch {
        // Player may already be destroyed.
      }
      this.player = null
    }
  }

  private applySeek(seconds: number): void {
    if (!this.player) return
    try {
      this.player.seekTo(seconds, true)
      this.player.playVideo()
    } catch (error) {
      console.error('[WatchPlayer] Failed to seek:', error)
    }
  }

  private readPlayerTime(): number | null {
    if (!this.player) return null
    try {
      const time = this.player.getCurrentTime()
      if (!Number.isFinite(time) || time < 0) return null
      if (this.heldSeek !== null && time <= 0) return null
      return time
    } catch {
      return null
    }
  }

  private startTimePolling(): void {
    if (this.rafId !== null) return

    const poll = () => {
      if (!this.isPlaying) {
        this.rafId = null
        return
      }

      this.syncTimeFromPlayer()
      this.rafId = requestAnimationFrame(poll)
    }

    this.rafId = requestAnimationFrame(poll)
  }

  private stopTimePolling(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private syncTimeFromPlayer(): void {
    if (!this.player || !this.isReady) return

    const time = this.readPlayerTime()
    if (time === null) return
    this.heldSeek = null
    this.currentTime = time
    this.notifyTime()
  }

  private notifyTime(): void {
    const time = this.currentTime
    this.timeListeners.forEach((listener) => listener(time))
  }
}

export const watchPlayerStore = new WatchPlayerStore()
