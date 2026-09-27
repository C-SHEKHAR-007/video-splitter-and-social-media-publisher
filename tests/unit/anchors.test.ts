import { describe, expect, it } from 'vitest'
import { anchorRect, layerRect, reanchor } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import { createTextLayer } from '@/models/layerFactory'
import { projectWith, source } from './helpers'

const reel = { width: 1080, height: 1920 }

describe('anchors', () => {
  const p = projectWith(source(1920, 1080), reel)
  const layout = computeLayout(p, 1080, 1920)

  it('resolves the canvas, the video and the areas around it', () => {
    expect(anchorRect('canvas', layout, reel)).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
    expect(anchorRect('video', layout, reel)).toEqual(layout!.video)
    expect(anchorRect('bottom-zone', layout, reel)).toEqual({ x: 0, y: 1264, width: 1080, height: 656 })
  })

  it('falls back to the canvas without a video', () => {
    expect(anchorRect('top-zone', null, reel)).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
  })

  it('video-anchored layers follow the video when it moves', () => {
    const layer = { ...createTextLayer(reel, layout, { anchor: 'video' }), x: 10, y: 20 }
    const moved = computeLayout({ ...p, videoFrame: { ...p.videoFrame, y: 100 } }, 1080, 1920)
    expect(layerRect(layer, layout, reel).y).toBe(676)
    expect(layerRect(layer, moved, reel).y).toBe(120)
  })

  it('re-anchoring keeps the absolute position', () => {
    const layer = { ...createTextLayer(reel, layout), x: 80, y: 100 }
    const next = reanchor(layer, 'bottom-zone', layout, reel)
    expect(layerRect({ ...layer, ...next, anchor: 'bottom-zone' }, layout, reel)).toEqual(
      layerRect(layer, layout, reel),
    )
  })
})
