import { describe, expect, it } from 'vitest'
import { computeLayout, containRect, outputSize } from '@/layout/computeLayout'
import { centerRect, fitVideo, withAspect } from '@/layout/videoFit'
import { normalizeCanvasSize, presetSize } from '@/models/canvasPresets'
import { createEmptyProject } from '@/models/project'
import { projectWith, source } from './helpers'

describe('fitVideo', () => {
  const hd = { width: 1920, height: 1080 }
  it('fits 16:9 into 9:16 at full width, centred', () => {
    expect(fitVideo(hd, { width: 1080, height: 1920 }, 'fit')).toEqual({
      x: 0,
      y: 656,
      width: 1080,
      height: 608,
    })
  })
  it('fills 9:16 by cropping the sides', () => {
    expect(fitVideo(hd, { width: 1080, height: 1920 }, 'fill')).toEqual({
      x: -1166, // round(-1166.5)
      y: 0,
      width: 3413,
      height: 1920,
    })
  })
  it('places 1:1 pixels centred', () => {
    expect(fitVideo(hd, { width: 1080, height: 1920 }, 'actual')).toEqual({
      x: -420,
      y: 420,
      width: 1920,
      height: 1080,
    })
  })
  it('fills an Original canvas exactly', () => {
    expect(fitVideo(hd, hd, 'fit')).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })
  it('corrects aspect and centres', () => {
    expect(withAspect({ x: 0, y: 0, width: 800, height: 800 }, hd)).toEqual({
      x: 0,
      y: 175,
      width: 800,
      height: 450,
    })
    expect(centerRect({ x: 5, y: 5, width: 100, height: 50 }, { width: 1000, height: 500 })).toEqual({
      x: 450,
      y: 225,
      width: 100,
      height: 50,
    })
  })
})

describe('canvas presets', () => {
  it('Original uses the video size, rounded to even', () => {
    expect(presetSize('original', { width: 1281, height: 719 }, { width: 1, height: 1 })).toEqual({
      width: 1282,
      height: 720,
    })
  })
  it('fixed presets ignore the video', () => {
    expect(presetSize('9:16', { width: 640, height: 480 }, { width: 1, height: 1 })).toEqual({
      width: 1080,
      height: 1920,
    })
    expect(presetSize('4:5', null, { width: 1, height: 1 })).toEqual({ width: 1080, height: 1350 })
  })
  it('clamps custom sizes', () => {
    expect(normalizeCanvasSize({ width: 9999, height: 3 })).toEqual({ width: 4096, height: 64 })
  })
})

describe('computeLayout', () => {
  it('returns null without a source', () => {
    expect(computeLayout(createEmptyProject(), 1920, 1080)).toBeNull()
  })

  it('uses the stored video rect and derives the areas above and below it', () => {
    const p = projectWith(source(1920, 1080), { width: 1080, height: 1920 })
    const layout = computeLayout(p, 1080, 1920)!
    expect(layout.video).toEqual({ x: 0, y: 656, width: 1080, height: 608 })
    expect(layout.zones.top).toEqual({ x: 0, y: 0, width: 1080, height: 656 })
    expect(layout.zones.bottom).toEqual({ x: 0, y: 1264, width: 1080, height: 656 })
  })

  it('works for a landscape canvas where the video fills it (no zones)', () => {
    const p = projectWith(source(1920, 1080))
    const layout = computeLayout(p, 1920, 1080)!
    expect(layout.video).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(layout.zones.top.height).toBe(0)
    expect(layout.zones.bottom.height).toBe(0)
  })

  it('scales to the export size with even edges', () => {
    const p = projectWith(source(1920, 1080), { width: 1080, height: 1920 }, {})
    p.videoFrame = { x: 33, y: 501, width: 901, height: 507 }
    const { video } = computeLayout(p, 720, 1280)!
    for (const v of Object.values(video)) expect(v % 2).toBe(0)
  })

  it('keeps a video that extends past the canvas (it is cropped at export)', () => {
    const p = projectWith(source(1920, 1080), { width: 1080, height: 1920 })
    p.videoFrame = { x: -200, y: 300, width: 1480, height: 832 }
    expect(computeLayout(p, 1080, 1920)!.video).toEqual({ x: -200, y: 300, width: 1480, height: 832 })
  })

  it('computes the output size from the canvas and export scale', () => {
    const p = projectWith(source(1920, 1080), { width: 1080, height: 1350 })
    expect(outputSize(p)).toEqual({ width: 1080, height: 1350 })
    p.export.outputScale = 0.5
    expect(outputSize(p)).toEqual({ width: 540, height: 676 })
    p.export.outputScale = 2 / 3
    expect(outputSize({ ...p, canvas: { ...p.canvas, width: 1080, height: 1920 } })).toEqual({
      width: 720,
      height: 1280,
    })
  })
})

describe('containRect', () => {
  it('still fits a source into a box', () => {
    expect(containRect(1920, 1080, { x: 0, y: 0, width: 1080, height: 1920 })).toEqual({
      x: 0,
      y: 656,
      width: 1080,
      height: 608,
    })
  })
})
