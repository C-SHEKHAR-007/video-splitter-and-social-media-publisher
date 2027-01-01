import { describe, expect, it } from 'vitest'
import { presetSize } from '@/models/canvasPresets'
import { createTextLayer } from '@/models/layerFactory'
import { fastSplitBlockers, offKeyframe, snapSplitsToKeyframes } from '@/services/fastSplitRules'
import { projectWith, source } from './helpers'

describe('fastSplitBlockers', () => {
  it('allows an untouched project: Original canvas, video filling it', () => {
    expect(fastSplitBlockers(projectWith(source(1920, 1080)))).toEqual([])
  })

  it('explains everything that would change the picture', () => {
    const p = projectWith(source(1920, 1080), { width: 1080, height: 1920 })
    p.layers = [createTextLayer(p.canvas, null)]
    p.export.outputScale = 0.5
    p.export.fps = 30
    const reasons = fastSplitBlockers(p)
    expect(reasons).toHaveLength(5)
    expect(reasons[0]).toMatch(/Original, 1920 × 1080/)
  })

  it('blocks HDR (it must be tone-mapped)', () => {
    expect(fastSplitBlockers(projectWith(source(1920, 1080, { hdr: 'hlg' })))).toEqual([
      expect.stringMatching(/HDR/),
    ])
  })

  it('ignores hidden layers', () => {
    const p = projectWith(source(1920, 1080))
    p.layers = [createTextLayer(p.canvas, null, { visible: false })]
    expect(fastSplitBlockers(p)).toEqual([])
  })
})

describe('snapSplitsToKeyframes', () => {
  const kf = [0, 250, 500, 750]
  it('moves cuts to their nearest keyframe', () => {
    expect(snapSplitsToKeyframes([240, 520], kf, 899, 30)).toEqual([250, 500])
  })
  it('merges cuts that land on the same keyframe and drops ones that would leave a too-short part', () => {
    expect(snapSplitsToKeyframes([240, 260, 880], kf, 899, 30)).toEqual([250, 750])
    expect(snapSplitsToKeyframes([10], kf, 899, 30)).toEqual([250])
    expect(snapSplitsToKeyframes([760], [0, 250, 500, 890], 899, 30)).toEqual([500])
  })
  it('reports cuts that are off keyframes', () => {
    expect(offKeyframe([250, 300, 500], kf)).toEqual([300])
  })
})

describe('sizes a canvas cannot have', () => {
  it('an odd or oversized video on its Original canvas can be split fast', () => {
    for (const [w, h] of [
      [853, 479],
      [5312, 2988],
    ] as const) {
      const size = presetSize('original', { width: w, height: h }, { width: w, height: h })
      expect(fastSplitBlockers(projectWith(source(w, h), size)), `${w}×${h}`).toEqual([])
      const moved = projectWith(source(w, h), size)
      moved.videoFrame = { ...moved.videoFrame, x: 10 }
      expect(fastSplitBlockers(moved)).toHaveLength(1)
    }
  })
  it('an even one still has to fill the canvas exactly', () => {
    const p = projectWith(source(1920, 1080))
    p.videoFrame = { ...p.videoFrame, x: 2 }
    expect(fastSplitBlockers(p)).toHaveLength(1)
  })
})
