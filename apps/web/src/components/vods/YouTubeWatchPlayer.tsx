import {
  createYouTubePlayer,
  getYouTubePlayerElementId,
  loadYouTubeAPI,
} from '@/lib/youtube-api'
import { resolveStartTime, watchPlayerStore } from '@/lib/watch-player-store'
import {
  readProgress,
  resumePosition,
  saveProgress,
  type WatchedVod,
} from '@/lib/watch-progress'
import { getTimecodeFromUrl } from '@/lib/watch-timecode'
import { useEffect } from 'react'

interface YouTubeWatchPlayerProps {
  youtubeId: string
  /** Remembered for "Continue Watching" as the viewer watches. */
  vod: WatchedVod
}

const YT_PLAYING = 1
const SAVE_INTERVAL_MS = 5000

export default function YouTubeWatchPlayer({
  youtubeId,
  vod,
}: YouTubeWatchPlayerProps) {
  useEffect(() => {
    if (!youtubeId) return

    const urlTime = getTimecodeFromUrl()
    const startAt = resolveStartTime(
      urlTime,
      urlTime === null ? resumePosition(readProgress(), vod.slug) : null,
    )
    const vodKey = vod.slug
    watchPlayerStore.begin(vodKey, startAt)

    // Nothing is saved until the video has played, so opening a VOD (or a
    // link with a time in it) and leaving right away changes nothing.
    let played = false
    const save = () => {
      if (!played) return
      const time = watchPlayerStore.getCurrentTimeFor(vodKey)
      if (time !== null) saveProgress(vod, time)
    }
    const saveTimer = window.setInterval(save, SAVE_INTERVAL_MS)
    const onHide = () => {
      if (document.visibilityState === 'hidden') save()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', save)

    let cancelled = false
    let attempts = 0
    const maxAttempts = 10
    const retryInterval = 1000
    const elementId = getYouTubePlayerElementId(youtubeId)

    const initPlayer = () => {
      if (cancelled) return true

      const element = document.getElementById(elementId)
      if (!element || !window.YT?.Player) {
        return false
      }

      const player = createYouTubePlayer(elementId, youtubeId, {
        onReady: () => {
          if (!cancelled) {
            watchPlayerStore.setPlayer(player)
            watchPlayerStore.markReady()
          }
        },
        onStateChange: (state) => {
          if (!cancelled) {
            watchPlayerStore.handleStateChange(state)
            if (state === YT_PLAYING) played = true
            else save()
          }
        },
        onError: (code) => {
          console.error('[YouTubeWatchPlayer] Player error:', code)
        },
      })

      watchPlayerStore.setPlayer(player)
      return true
    }

    let retryTimer: number | undefined

    const scheduleRetry = () => {
      if (cancelled) return
      retryTimer = window.setTimeout(attemptInitialization, retryInterval)
    }

    const attemptInitialization = async () => {
      retryTimer = undefined
      if (cancelled) return
      if (attempts >= maxAttempts) {
        console.error(
          '[YouTubeWatchPlayer] Max initialization attempts reached',
        )
        return
      }

      attempts++
      try {
        await loadYouTubeAPI()
      } catch (error) {
        console.error('[YouTubeWatchPlayer] Failed to load YouTube API:', error)
        scheduleRetry()
        return
      }

      if (cancelled) return
      if (!initPlayer()) scheduleRetry()
    }

    attemptInitialization()

    return () => {
      save()
      window.clearInterval(saveTimer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', save)
      cancelled = true
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
      watchPlayerStore.destroy()
    }
  }, [youtubeId, vod.slug])

  return null
}
