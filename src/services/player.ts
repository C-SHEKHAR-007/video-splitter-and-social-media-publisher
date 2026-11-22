import type { FpsFraction } from '@shared/media'
import { usePlaybackStore } from '@/store/playbackStore'
import { clamp } from '@/utils/math'
import { frameSeekTime, secondsToFrame } from '@/utils/time'

/**
 * Owns the preview <video>. Seeks to frame midpoints and reports the frame actually presented via
 * requestVideoFrameCallback (PLAN §8, fix F5). Components talk to this, not to the element.
 */
class Player {
  private el: HTMLVideoElement | null = null
  private fps: FpsFraction = { num: 30, den: 1 }
  private frameCount = 0
  private callbackId: number | null = null

  attach(el: HTMLVideoElement, fps: FpsFraction, frameCount: number): () => void {
    this.detach()
    this.el = el
    this.fps = fps
    this.frameCount = frameCount
    const store = usePlaybackStore.getState()
    store.setCurrentFrame(0)
    store.setPlaying(false)
    // The chosen speed carries over to a new (or re-opened) video.
    el.playbackRate = store.rate

    const onPlay = () => usePlaybackStore.getState().setPlaying(true)
    const onPause = () => usePlaybackStore.getState().setPlaying(false)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onPause)
    this.watchFrames()

    return () => {
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('ended', onPause)
      if (this.el === el) this.detach()
    }
  }

  private detach(): void {
    if (this.el && this.callbackId !== null) this.el.cancelVideoFrameCallback(this.callbackId)
    this.callbackId = null
    this.el = null
  }

  private watchFrames(): void {
    const el = this.el
    if (!el) return
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (this.el !== el) return
      const frame = clamp(secondsToFrame(metadata.mediaTime, this.fps), 0, Math.max(0, this.frameCount - 1))
      usePlaybackStore.getState().setCurrentFrame(frame)
      this.callbackId = el.requestVideoFrameCallback(onFrame)
    }
    this.callbackId = el.requestVideoFrameCallback(onFrame)
  }

  get lastFrame(): number {
    return Math.max(0, this.frameCount - 1)
  }

  togglePlay(): void {
    const el = this.el
    if (!el) return
    if (el.paused) {
      if (usePlaybackStore.getState().currentFrame >= this.lastFrame) this.seekFrame(0)
      void el.play()
    } else el.pause()
  }

  pause(): void {
    this.el?.pause()
  }

  /** K: pause, and undo the speed-ups L made (back to the speed chosen in the menu). */
  stop(): void {
    this.pause()
    if (this.baseRate !== null) {
      const base = this.baseRate
      this.baseRate = null
      this.applyRate(base)
    }
  }

  seekFrame(frame: number): void {
    const el = this.el
    if (!el) return
    const target = clamp(Math.round(frame), 0, this.lastFrame)
    // Update immediately so rapid steps accumulate; the frame callback confirms what is shown.
    usePlaybackStore.getState().setCurrentFrame(target)
    el.currentTime = frameSeekTime(target, this.fps)
  }

  step(frames: number): void {
    this.pause()
    this.seekFrame(usePlaybackStore.getState().currentFrame + frames)
  }

  stepSeconds(seconds: number): void {
    this.step(Math.round((seconds * this.fps.num) / this.fps.den))
  }

  /** The speed before L sped it up (K goes back to it); null when L hasn't. */
  private baseRate: number | null = null

  /** Playback speed chosen in the menu (also kept for the next video). */
  setRate(rate: number): void {
    this.baseRate = null
    this.applyRate(rate)
  }

  private applyRate(rate: number): void {
    usePlaybackStore.getState().setRate(rate)
    if (this.el) this.el.playbackRate = rate
  }

  /** L: play; pressed again while playing, faster (1× → 1.5× → 2×). */
  playForward(): void {
    const el = this.el
    if (!el) return
    if (el.paused) {
      if (usePlaybackStore.getState().currentFrame >= this.lastFrame) this.seekFrame(0)
      void el.play()
      return
    }
    const steps = [1, 1.5, 2]
    const rate = usePlaybackStore.getState().rate
    const next = steps.find((r) => r > rate)
    if (!next) return
    if (this.baseRate === null) this.baseRate = rate
    this.applyRate(next)
  }

  /** J: back a few seconds, still playing if it was. */
  skipSeconds(seconds: number): void {
    this.seekFrame(
      usePlaybackStore.getState().currentFrame + Math.round((seconds * this.fps.num) / this.fps.den),
    )
  }

  setVolume(volume: number, muted: boolean): void {
    if (!this.el) return
    this.el.volume = volume
    this.el.muted = muted
  }
}

export const player = new Player()
