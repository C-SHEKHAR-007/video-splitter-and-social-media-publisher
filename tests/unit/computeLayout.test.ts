import { describe, expect, it } from 'vitest'
import { computeLayout, containRect } from '@/layout/computeLayout'
import { createEmptyProject, type Project, type SourceVideo } from '@/models/project'

function withSource(width: number, height: number, patch: Partial<Project> = {}): Project {
  const source: SourceVideo = {
    path: '/v.mp4',
    width,
    height,
    duration: 10,
    fps: { num: 30, den: 1 },
    frameCount: 300,
    isVfr: false,
    hasAudio: true,
    videoCodec: 'h264',
    colorSpace: 'bt709',
    colorRange: 'tv',
    sizeBytes: 1,
  }
  return { ...createEmptyProject(), source, ...patch }
}

describe('containRect', () => {
  it('fits 16:9 into 9:16 at full width', () => {
    expect(containRect(1920, 1080, { x: 0, y: 0, width: 1080, height: 1920 })).toEqual({
      x: 0,
      y: 656,
      width: 1080,
      height: 608,
    })
  })

  it('fills the canvas with a 9:16 source', () => {
    expect(containRect(1080, 1920, { x: 0, y: 0, width: 1080, height: 1920 })).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 1920,
    })
  })
})

describe('computeLayout', () => {
  it('returns null without a source', () => {
    expect(computeLayout(createEmptyProject(), 1080, 1920)).toBeNull()
  })

  it('gives the plan §4 example for 1920×1080', () => {
    const layout = computeLayout(withSource(1920, 1080), 1080, 1920)!
    expect(layout.video).toEqual({ x: 0, y: 656, width: 1080, height: 608 })
    expect(layout.zones.top).toEqual({ x: 0, y: 0, width: 1080, height: 656 })
    expect(layout.zones.bottom).toEqual({ x: 0, y: 1264, width: 1080, height: 656 })
    expect(layout.safe).toEqual({ top: 160, right: 160, bottom: 420, left: 40 })
  })

  it('keeps every rect edge on even pixels at 720×1280 (fix A4)', () => {
    for (const [w, h] of [
      [1920, 1080],
      [1280, 720],
      [640, 480],
      [2560, 1080],
    ] as const) {
      const { video } = computeLayout(withSource(w, h), 720, 1280)!
      for (const v of Object.values(video)) expect(v % 2).toBe(0)
      expect(video.x + video.width).toBeLessThanOrEqual(720)
    }
  })

  it('scales design-space offsets and safe area to the output size', () => {
    const p = withSource(1920, 1080, { videoFrame: { scale: 1, offsetX: 0, offsetY: -300 } })
    const full = computeLayout(p, 1080, 1920)!
    const small = computeLayout(p, 720, 1280)!
    expect(full.video.y).toBe(356)
    expect(small.video.y).toBe(even(full.video.y * (2 / 3)))
    expect(small.safe.bottom).toBe(280)
  })

  it('zooms the video around the canvas center', () => {
    const { video } = computeLayout(
      withSource(1920, 1080, { videoFrame: { scale: 1.5, offsetX: 0, offsetY: 0 } }),
      1080,
      1920,
    )!
    expect(video).toEqual({ x: -270, y: 504, width: 1620, height: 912 })
  })
})

function even(n: number): number {
  return Math.round(n / 2) * 2
}
