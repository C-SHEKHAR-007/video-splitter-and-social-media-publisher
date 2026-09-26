import { describe, expect, it } from 'vitest'
import { anchorRect, layerRect, reanchor } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import { createTextLayer } from '@/models/layerFactory'
import { createEmptyProject, type Project } from '@/models/project'

function project(width: number, height: number): Project {
  return {
    ...createEmptyProject(),
    source: {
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
    },
  }
}

describe('anchors', () => {
  const wide = computeLayout(project(1920, 1080), 1080, 1920)
  const sd = computeLayout(project(640, 480), 1080, 1920)

  it('resolves zones from the layout', () => {
    expect(anchorRect('bottom-zone', wide)).toEqual({ x: 0, y: 1264, width: 1080, height: 656 })
    expect(anchorRect('video', wide)).toEqual(wide!.video)
    expect(anchorRect('canvas', wide)).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
  })

  it('falls back to the canvas without a video', () => {
    expect(anchorRect('top-zone', null)).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
  })

  it('moves bottom-zone layers with the zone when the aspect ratio changes', () => {
    const layer = { ...createTextLayer(wide, { anchor: 'bottom-zone' }), x: 80, y: 100 }
    expect(layerRect(layer, wide).y).toBe(1364)
    // 4:3 video is taller (810 px), so the bottom zone starts lower.
    expect(layerRect(layer, sd).y).toBe(sd!.zones.bottom.y + 100)
    expect(layerRect(layer, sd).y).toBeGreaterThan(1364)
  })

  it('re-anchoring keeps the absolute position', () => {
    const layer = { ...createTextLayer(wide, { anchor: 'top-zone' }), x: 80, y: 100 }
    const moved = reanchor(layer, 'bottom-zone', wide)
    expect(layerRect({ ...layer, ...moved, anchor: 'bottom-zone' }, wide)).toEqual(layerRect(layer, wide))
  })
})
