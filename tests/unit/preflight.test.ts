import { describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT_SETTINGS } from '@/models/export'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import { createEmptyProject, type Project } from '@/models/project'
import { estimateBytes, formatBytes, safeAreaIntrusions } from '@/services/preflightChecks'

function project(): Project {
  return {
    ...createEmptyProject(),
    source: {
      path: '/v.mp4',
      width: 1920,
      height: 1080,
      duration: 60,
      fps: { num: 30, den: 1 },
      frameCount: 1800,
      isVfr: false,
      hasAudio: true,
      videoCodec: 'h264',
      colorSpace: 'bt709',
      colorRange: 'tv',
      sizeBytes: 1,
    },
  }
}

describe('estimateBytes', () => {
  it('estimates about 49 MB per minute at the balanced 1080p default', () => {
    expect(formatBytes(estimateBytes(DEFAULT_EXPORT_SETTINGS, 60))).toBe('50 MB')
  })

  it('halves for 720p and drops audio when excluded', () => {
    const full = estimateBytes(DEFAULT_EXPORT_SETTINGS, 60)
    const small = estimateBytes(
      { ...DEFAULT_EXPORT_SETTINGS, resolution: '720x1280', includeAudio: false },
      60,
    )
    expect(small).toBeLessThan(full / 2)
  })
})

describe('safeAreaIntrusions', () => {
  it('flags layers that cross the Reels UI margins', () => {
    const p = project()
    const inside = createTextLayer(null, {
      name: 'Title',
      anchor: 'canvas',
      x: 100,
      y: 300,
      width: 800,
      height: 200,
    })
    const low = createTextLayer(null, {
      name: 'Follow',
      anchor: 'canvas',
      x: 100,
      y: 1700,
      width: 800,
      height: 120,
    })
    const right = createImageLayer(
      { id: 'a', name: 'l.png', mime: 'image/png', dataUrl: '', width: 200, height: 200 },
      null,
      { kind: 'logo' },
    )
    p.layers = [inside, low, { ...right, anchor: 'canvas', x: 1000, y: 800 }]
    expect(safeAreaIntrusions(p)).toEqual(['Follow', 'Logo'])
  })

  it('ignores hidden layers', () => {
    const p = project()
    p.layers = [createTextLayer(null, { name: 'Hidden', anchor: 'canvas', x: 0, y: 0, visible: false })]
    expect(safeAreaIntrusions(p)).toEqual([])
  })
})
