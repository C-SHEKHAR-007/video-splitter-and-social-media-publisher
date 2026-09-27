import { describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT_SETTINGS } from '@/models/export'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import { estimateBytes, formatBytes, safeAreaIntrusions } from '@/services/preflightChecks'
import { projectWith, source } from './helpers'

const reel = { width: 1080, height: 1920 }

describe('estimateBytes', () => {
  it('estimates about 50 MB per minute for a 1080×1920 balanced export', () => {
    expect(formatBytes(estimateBytes(DEFAULT_EXPORT_SETTINGS, 60, reel))).toBe('50 MB')
  })

  it('scales with pixel count and export scale, and drops audio when excluded', () => {
    const full = estimateBytes(DEFAULT_EXPORT_SETTINGS, 60, reel)
    expect(estimateBytes(DEFAULT_EXPORT_SETTINGS, 60, { width: 1920, height: 1080 })).toBe(full)
    expect(
      estimateBytes({ ...DEFAULT_EXPORT_SETTINGS, outputScale: 0.5, includeAudio: false }, 60, reel),
    ).toBeLessThan(full / 3)
  })
})

describe('safeAreaIntrusions', () => {
  const layers = () => [
    createTextLayer(reel, null, { name: 'Title', x: 100, y: 300, width: 800, height: 200 }),
    createTextLayer(reel, null, { name: 'Follow', x: 100, y: 1700, width: 800, height: 120 }),
    {
      ...createImageLayer(
        { id: 'a', name: 'l.png', mime: 'image/png', dataUrl: '', width: 200, height: 200 },
        reel,
        { kind: 'logo' },
      ),
      x: 1000,
      y: 800,
    },
  ]

  it('is empty while the guide is off (the default)', () => {
    expect(safeAreaIntrusions(projectWith(source(1920, 1080), reel, { layers: layers() }))).toEqual([])
  })

  it('flags layers that cross the margins when the guide is on', () => {
    const p = projectWith(source(1920, 1080), reel, { layers: layers() })
    p.canvas.safeAreaEnabled = true
    expect(safeAreaIntrusions(p)).toEqual(['Follow', 'Logo'])
  })

  it('ignores hidden layers', () => {
    const p = projectWith(source(1920, 1080), reel, {
      layers: [createTextLayer(reel, null, { name: 'Hidden', x: 0, y: 0, visible: false })],
    })
    p.canvas.safeAreaEnabled = true
    expect(safeAreaIntrusions(p)).toEqual([])
  })
})
