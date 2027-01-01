import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FpsFraction } from '@shared/media'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { splitAtPlayhead } from '@/components/Timeline/timelineActions'
import { nearestFrame } from '@/utils/time'
import { source } from './helpers'

vi.mock('@/platform', async () => ({
  platform: (await import('@/platform/mockPlatform')).createMockPlatform(),
  isElectron: false,
}))

const RATES: Record<string, FpsFraction> = {
  '23.976': { num: 24000, den: 1001 },
  '29.97': { num: 30000, den: 1001 },
  '30': { num: 30, den: 1 },
  '60': { num: 60, den: 1 },
}
const frame = () => usePlaybackStore.getState().currentFrame

/** A <video> that reports frame times as Chromium does: cut to a microsecond (or ms, as WebM stores them). */
class FakeVideo extends EventTarget {
  paused = true
  readyState = 0
  playbackRate = 1
  private callbacks: VideoFrameRequestCallback[] = []
  private time = 0
  constructor(
    private fps: FpsFraction,
    private unit: number,
    /** When its first frame starts (sound first). */
    private offset = 0,
  ) {
    super()
  }
  get currentTime() {
    return this.time
  }
  set currentTime(t: number) {
    this.time = t
  }
  /** The frame really on screen. */
  get shown() {
    return Math.floor((Math.max(0, this.time - this.offset) * this.fps.num) / this.fps.den + 1e-6)
  }
  present(f = this.shown) {
    const mediaTime = Math.floor((this.offset + (f * this.fps.den) / this.fps.num) * this.unit) / this.unit
    for (const cb of this.callbacks.splice(0)) cb(0, { mediaTime } as VideoFrameCallbackMetadata)
  }
  requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
    return this.callbacks.push(cb)
  }
  cancelVideoFrameCallback() {
    this.callbacks = []
  }
  async play() {
    this.paused = false
    this.dispatchEvent(new Event('play'))
  }
  pause() {
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }
}
const attach = (v: FakeVideo) => {
  const detach = player.attach(v as unknown as HTMLVideoElement)
  v.present() // the first picture, once loaded
  return detach
}

describe.each(Object.entries(RATES))('the playhead at %s fps', (_name, fps) => {
  for (const unit of [1e6, 1e3]) {
    it(`stepping never sticks, and playing reports the frame shown (times to 1/${unit} s)`, () => {
      const video = new FakeVideo(fps, unit)
      player.setVideo(fps, 2000)
      const detach = attach(video)
      for (let f = 1; f <= 300; f++) {
        player.step(1)
        video.present()
        expect([frame(), video.shown]).toEqual([f, f])
      }
      void video.play()
      for (let f = 301; f < 1500; f++) {
        video.present(f)
        expect(frame()).toBe(f)
      }
      detach()
    })
  }

  it('S after a pause cuts exactly at the frame on screen', () => {
    useEditorStore.getState().newProject()
    useEditorStore.getState().setSource(source(1920, 1080, { fps, frameCount: 2000 }))
    player.setVideo(fps, 2000)
    const video = new FakeVideo(fps, 1e6)
    const detach = attach(video)
    void video.play()
    video.present(299)
    video.pause()
    splitAtPlayhead()
    expect(useEditorStore.getState().project.splits).toEqual([299])
    detach()
  })
})

describe('the playhead', () => {
  const fps = RATES['30']!
  beforeEach(() => void player.setVideo(fps, 900))

  it('works before the preview copy is ready, which then opens at it', () => {
    player.seekFrame(450)
    expect(frame()).toBe(450)
    player.step(1)
    expect(frame()).toBe(451)
    const video = new FakeVideo(fps, 1e6)
    const detach = attach(video)
    expect(video.shown).toBe(451)
    expect(frame()).toBe(451)
    detach()
  })

  it('starts again at 0 for another video, and stays inside it', () => {
    player.seekFrame(800)
    player.setVideo(fps, 300)
    expect(frame()).toBe(0)
    player.seekFrame(800)
    expect(frame()).toBe(299)
  })

  it('a picture that lasts several frames (variable frame rate) does not hold it back', () => {
    const video = new FakeVideo(fps, 1e6)
    const detach = attach(video)
    for (let f = 1; f <= 5; f++) {
      player.step(1)
      video.present(0) // still the first picture
      expect(frame()).toBe(f)
    }
    detach()
  })

  it('frame 0 is the first picture, also when the sound starts 2 s earlier', () => {
    player.seekFrame(450) // asked for before anything is shown
    const video = new FakeVideo(fps, 1e6, 2.023)
    const detach = attach(video)
    expect([frame(), video.shown]).toEqual([450, 450])
    player.seekFrame(0)
    video.present()
    expect([frame(), video.shown]).toEqual([0, 0])
    void video.play()
    video.present(77)
    expect(frame()).toBe(77)
    detach()
  })

  it('pausing inside a held picture leaves the playhead where playback got', () => {
    const video = new FakeVideo(fps, 1e6)
    const detach = attach(video)
    void video.play()
    video.present(10)
    video.currentTime = 3.01 // the picture of frame 10 is still up
    video.pause()
    expect(frame()).toBe(90)
    detach()
  })

  it('rounds to the nearest frame', () => {
    expect(nearestFrame(0.066733, RATES['29.97']!)).toBe(2)
    expect(nearestFrame(0, fps)).toBe(0)
  })
})
