import { describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'

describe('layer factories', () => {
  it('centres a new title in the top zone', () => {
    const t = createTextLayer(null)
    expect(t).toMatchObject({
      type: 'text',
      anchor: 'top-zone',
      x: 160,
      width: 760,
      fontFamily: 'Poppins',
      autoFit: true,
    })
  })

  it('keeps a new centred title inside the default safe area', () => {
    const t = createTextLayer(null)
    expect(t.x).toBeGreaterThanOrEqual(40)
    expect(t.x + t.width).toBeLessThanOrEqual(1080 - 160)
    expect(t.x + t.width / 2).toBe(540)
  })

  it('fits an image to 480 px, keeping its aspect ratio', () => {
    const img = createImageLayer(
      { id: 'a', name: 'banner.png', mime: 'image/png', dataUrl: '', width: 1600, height: 400 },
      null,
    )
    expect([img.width, img.height, img.name]).toEqual([480, 120, 'banner'])
  })

  it('places logos small and bottom-right', () => {
    const logo = createImageLayer(
      { id: 'a', name: 'l.png', mime: 'image/png', dataUrl: '', width: 512, height: 512 },
      null,
      { kind: 'logo' },
    )
    expect([logo.width, logo.height, logo.anchor, logo.x]).toEqual([200, 200, 'bottom-zone', 680])
  })

  it('never upscales small images', () => {
    const img = createImageLayer(
      { id: 'a', name: 'i.png', mime: 'image/png', dataUrl: '', width: 100, height: 50 },
      null,
    )
    expect([img.width, img.height]).toEqual([100, 50])
  })
})
