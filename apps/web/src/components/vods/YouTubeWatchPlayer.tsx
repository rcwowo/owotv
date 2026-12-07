import {
  createYouTubePlayer,
  getYouTubePlayerElementId,
  loadYouTubeAPI,
} from '@/lib/youtube-api'
import { watchPlayerStore } from '@/lib/watch-player-store'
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

    // A time in the link wins over where the viewer left off.
    const resumeAt =
      getTimecodeFromUrl() === null
        ? resumePosition(readProgress(), vod.slug)
        : null

    // Nothing is saved until the video has played, so opening a VOD (or a
    // link with a time in it) and leaving right away changes nothing.
    let played = false
    const save = () => {
      if (played) saveProgress(vod, watchPlayerStore.getCurrentTime())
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

      watchPlayerStore.destroy()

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
      // Applied once the player is ready.
      if (resumeAt) watchPlayerStore.seekTo(resumeAt)
      return true
    }

    const attemptInitialization = async () => {
      if (cancelled || attempts >= maxAttempts) {
        if (attempts >= maxAttempts) {
          console.error(
            '[YouTubeWatchPlayer] Max initialization attempts reached',
          )
        }
        return
      }

      attempts++
      await loadYouTubeAPI()

      if (!initPlayer()) {
        window.setTimeout(attemptInitialization, retryInterval)
      }
    }

    attemptInitialization()

    return () => {
      save()
      window.clearInterval(saveTimer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', save)
      cancelled = true
      watchPlayerStore.destroy()
    }
  }, [youtubeId, vod.slug])

  return null
}
