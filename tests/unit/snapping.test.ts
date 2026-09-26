import { describe, expect, it } from 'vitest'
import { normalizeAngle, snapAngle, snapRect } from '@/layout/snapping'

describe('snapRect', () => {
  const targets = { x: [0, 540, 1080], y: [0, 960, 1920] }

  it('snaps the centre to the canvas centre', () => {
    const r = snapRect({ x: 336, y: 100, width: 400, height: 200 }, targets, 8)
    expect(r.x).toBe(340)
    expect(r.guides.x).toEqual([540])
  })

  it('snaps edges and reports all touching guides', () => {
    const r = snapRect({ x: 3, y: 1715, width: 1080, height: 200 }, targets, 8)
    expect([r.x, r.y]).toEqual([0, 1720])
    expect(r.guides.x).toEqual([0, 540, 1080])
    expect(r.guides.y).toEqual([1920])
  })

  it('leaves the rect alone outside the threshold', () => {
    const r = snapRect({ x: 100, y: 100, width: 50, height: 50 }, targets, 8)
    expect([r.x, r.y]).toEqual([100, 100])
    expect(r.guides).toEqual({ x: [], y: [] })
  })

  it('prefers the closest target', () => {
    expect(snapRect({ x: 535, y: 0, width: 10, height: 10 }, { x: [540, 541], y: [] }, 8).x).toBe(535)
  })
})

describe('angles', () => {
  it('snaps near multiples of the step', () => {
    expect(snapAngle(88, 90, 3)).toBe(90)
    expect(snapAngle(80, 90, 3)).toBe(80)
    expect(snapAngle(46, 15, 2)).toBe(45)
  })

  it('normalizes to (-180, 180]', () => {
    expect(normalizeAngle(270)).toBe(-90)
    expect(normalizeAngle(-190)).toBe(170)
    expect(normalizeAngle(180)).toBe(180)
  })
})
