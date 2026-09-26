import { describe, expect, it } from 'vitest'
import { angleTo, hitTest, resizeRect } from '@/layout/transform'

const r = { x: 100, y: 100, width: 200, height: 100 }
const opts = { keepAspect: false, minSize: 10 }
const close = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => {
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(a[k]).toBeCloseTo(b[k], 6)
}

describe('hitTest', () => {
  it('hits inside an unrotated rect', () => {
    expect(hitTest({ x: 150, y: 150 }, r, 0)).toBe(true)
    expect(hitTest({ x: 99, y: 150 }, r, 0)).toBe(false)
  })

  it('accounts for rotation', () => {
    // Rotated 90°, the 200×100 box becomes 100 wide and 200 tall around (200,150).
    expect(hitTest({ x: 200, y: 60 }, r, 90)).toBe(true)
    expect(hitTest({ x: 110, y: 150 }, r, 90)).toBe(false)
  })
})

describe('resizeRect', () => {
  it('drags the right edge', () => {
    close(resizeRect(r, 0, { sx: 1, sy: 0 }, { x: 50, y: 999 }, opts), {
      x: 100,
      y: 100,
      width: 250,
      height: 100,
    })
  })

  it('drags the top-left corner, keeping the bottom-right fixed', () => {
    close(resizeRect(r, 0, { sx: -1, sy: -1 }, { x: 20, y: 10 }, opts), {
      x: 120,
      y: 110,
      width: 180,
      height: 90,
    })
  })

  it('keeps the aspect ratio on corners when asked', () => {
    const out = resizeRect(r, 0, { sx: 1, sy: 1 }, { x: 100, y: 0 }, { ...opts, keepAspect: true })
    close(out, { x: 100, y: 100, width: 300, height: 150 })
  })

  it('respects the minimum size', () => {
    const out = resizeRect(r, 0, { sx: 1, sy: 0 }, { x: -500, y: 0 }, opts)
    expect(out.width).toBe(10)
    expect(out.x).toBe(100)
  })

  it('keeps the opposite edge fixed in world space when rotated', () => {
    // Rotated 90°: the local right edge points down. Dragging it down by 40 grows width by 40.
    const out = resizeRect(r, 90, { sx: 1, sy: 0 }, { x: 0, y: 40 }, opts)
    expect(out.width).toBeCloseTo(240)
    expect(out.height).toBeCloseTo(100)
    // The fixed (local left) edge centre was at world (200, 50) and must stay there.
    const cx = out.x + out.width / 2
    const cy = out.y + out.height / 2
    expect(cx).toBeCloseTo(200)
    expect(cy - out.width / 2).toBeCloseTo(50)
  })
})

describe('angleTo', () => {
  it('is 0 straight up and 90 to the right', () => {
    expect(angleTo(r, { x: 200, y: 0 })).toBeCloseTo(0)
    expect(angleTo(r, { x: 400, y: 150 })).toBeCloseTo(90)
  })
})
