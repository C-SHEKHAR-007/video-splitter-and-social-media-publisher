import type { FpsFraction } from '@shared/media'
import { usePlaybackStore } from '@/store/playbackStore'
import { clamp } from '@/utils/math'
import { frameSeekTime, nearestFrame, secondsToFrame } from '@/utils/time'

/**
 * Owns the preview <video>. Seeks to frame midpoints and reports the frame actually presented via
 * requestVideoFrameCallback (PLAN §8, fix F5). Components talk to this, not to the element.
 */
class Player {
  private el: HTMLVideoElement | null = null
  private fps: FpsFraction = { num: 30, den: 1 }
  private frameCount = 0
  private callbackId: number | null = null
  /** The frame last sought, until it plays: the playhead stays on it (its picture may start earlier, as in
   * variable frame rate video, and frames still arriving from before the seek don't pull it back). */
  private sought: number | null = null
  /**
   * Media time of the video's first frame: frame 0, as the export counts. Not 0 when the sound starts
   * first, and a preview copy has its own. Measured from the first picture shown; null until then.
   */
  private offset: number | null = null

  /**
   * The video being edited, known before (or without) anything to show: a preview copy takes minutes, and
   * the playhead works meanwhile. Returns a function that forgets it.
   */
  setVideo(fps: FpsFraction, frameCount: number): () => void {
    this.fps = fps
    this.frameCount = frameCount
    this.sought = null
    usePlaybackStore.getState().setCurrentFrame(0)
    return () => {
      this.frameCount = 0
      this.sought = null
      usePlaybackStore.getState().setCurrentFrame(0)
    }
  }

  /** Shows the video set with setVideo in this element, at the playhead. */
  attach(el: HTMLVideoElement): () => void {
    this.detach()
    this.el = el
    this.offset = null
    const store = usePlaybackStore.getState()
    store.setPlaying(false)
    if (store.currentFrame > 0) this.seekFrame(store.currentFrame)
    // The chosen speed carries over to a new (or re-opened) video.
    el.playbackRate = store.rate

    const onPlay = () => {
      this.sought = null
      usePlaybackStore.getState().setPlaying(true)
    }
    const onPause = () => {
      usePlaybackStore.getState().setPlaying(false)
      // Paused well into a picture that is held (variable frame rate): the playhead goes to where playback
      // got, not to where that picture began. A frame or two ahead is only the next one not shown yet.
      if (this.el !== el || this.offset === null || this.sought !== null) return
      const at = secondsToFrame(Math.max(0, el.currentTime - this.offset), this.fps)
      if (at > usePlaybackStore.getState().currentFrame + 2) this.seekFrame(at)
    }
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('ended', onPause)
    this.watchFrames()
    // Already showing something: show it again, so its time can be read.
    if (el.readyState >= 2) el.currentTime = 0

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
    usePlaybackStore.getState().setPlaying(false)
  }

  private watchFrames(): void {
    const el = this.el
    if (!el) return
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (this.el !== el) return
      if (this.offset === null) {
        this.offset = metadata.mediaTime
        // A seek asked for before this was known.
        if (this.sought !== null) el.currentTime = this.offset + frameSeekTime(this.sought, this.fps)
      }
      if (this.sought === null)
        usePlaybackStore
          .getState()
          .setCurrentFrame(clamp(nearestFrame(metadata.mediaTime - this.offset, this.fps), 0, this.lastFrame))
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
    if (!this.frameCount) return
    const target = clamp(Math.round(frame), 0, this.lastFrame)
    // Update immediately so rapid steps accumulate.
    usePlaybackStore.getState().setCurrentFrame(target)
    const el = this.el
    if (!el) return
    this.sought = el.paused || this.offset === null ? target : null
    if (this.offset !== null) el.currentTime = this.offset + frameSeekTime(target, this.fps)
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
