import type { Rect } from '@/models/geometry'

export interface SnapTargets {
  x: number[]
  y: number[]
}

export interface SnapResult {
  x: number
  y: number
  guides: { x: number[]; y: number[] }
}

function snapAxis(start: number, size: number, targets: number[], threshold: number) {
  const edges = [start, start + size / 2, start + size]
  let best: { delta: number; target: number } | null = null
  for (const target of targets) {
    for (const edge of edges) {
      const delta = target - edge
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta)))
        best = { delta, target }
    }
  }
  if (!best) return { value: start, guides: [] }
  const value = start + best.delta
  // Report every target the snapped rect now touches, for drawing guides.
  const snapped = [value, value + size / 2, value + size]
  return { value, guides: targets.filter((t) => snapped.some((e) => Math.abs(e - t) < 0.5)) }
}

/** Snaps a moving rect's left/center/right and top/middle/bottom to the nearest target lines. */
export function snapRect(rect: Rect, targets: SnapTargets, threshold: number): SnapResult {
  const sx = snapAxis(rect.x, rect.width, targets.x, threshold)
  const sy = snapAxis(rect.y, rect.height, targets.y, threshold)
  return { x: sx.value, y: sy.value, guides: { x: sx.guides, y: sy.guides } }
}

/** Snaps an angle (degrees) to multiples of `step` when within `threshold`. */
export function snapAngle(degrees: number, step: number, threshold: number): number {
  const nearest = Math.round(degrees / step) * step
  return Math.abs(nearest - degrees) <= threshold ? nearest : degrees
}

export function normalizeAngle(degrees: number): number {
  const a = ((degrees % 360) + 360) % 360
  return a > 180 ? a - 360 : a
}
