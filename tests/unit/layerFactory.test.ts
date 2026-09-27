import { describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'

const reel = { width: 1080, height: 1920 }
const wide = { width: 1920, height: 1080 }
const asset = (width: number, height: number) => ({
  id: 'a',
  name: 'banner.png',
  mime: 'image/png',
  dataUrl: '',
  width,
  height,
})

describe('layer factories', () => {
  it('centres a new title near the top of any canvas', () => {
    for (const canvas of [reel, wide, { width: 1080, height: 1080 }]) {
      const t = createTextLayer(canvas, null)
      expect(t.anchor).toBe('canvas')
      expect(t.x + t.width / 2).toBe(canvas.width / 2)
      expect(t.y).toBe(Math.round(canvas.height * 0.1))
    }
  })

  it('sizes text to the canvas: 760 px / 80 px font on 1080 wide, same on 1920×1080', () => {
    expect(createTextLayer(reel, null)).toMatchObject({ width: 760, fontSize: 80, x: 160 })
    expect(createTextLayer({ width: 540, height: 960 }, null)).toMatchObject({ width: 380, fontSize: 40 })
  })

  it('keeps a new 9:16 title inside the Reels safe area (left 40, right 160)', () => {
    const t = createTextLayer(reel, null)
    expect(t.x).toBeGreaterThanOrEqual(40)
    expect(t.x + t.width).toBeLessThanOrEqual(1080 - 160)
  })

  it('centres an image, keeping aspect, never upscaling', () => {
    expect(createImageLayer(asset(1600, 400), reel)).toMatchObject({
      width: 480,
      height: 120,
      x: 300,
      y: 900,
      name: 'banner',
    })
    expect(createImageLayer(asset(100, 50), reel)).toMatchObject({ width: 100, height: 50 })
  })

  it('places logos bottom-right with a margin', () => {
    const logo = createImageLayer(asset(512, 512), wide, { kind: 'logo' })
    expect(logo).toMatchObject({
      width: 200,
      height: 200,
      anchor: 'canvas',
      x: 1920 - 200 - 60,
      y: 1080 - 200 - 60,
      name: 'Logo',
    })
  })
})
