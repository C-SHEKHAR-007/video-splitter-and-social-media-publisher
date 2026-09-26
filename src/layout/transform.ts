import type { Rect } from '@/models/geometry'

export interface Point {
  x: number
  y: number
}

const rad = (deg: number) => (deg * Math.PI) / 180

function rotate(p: Point, deg: number): Point {
  const c = Math.cos(rad(deg))
  const s = Math.sin(rad(deg))
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

export function center(r: Rect): Point {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

/** Is a design-space point inside a rect rotated about its centre? */
export function hitTest(p: Point, rect: Rect, rotation: number): boolean {
  const c = center(rect)
  const local = rotate({ x: p.x - c.x, y: p.y - c.y }, -rotation)
  return Math.abs(local.x) <= rect.width / 2 && Math.abs(local.y) <= rect.height / 2
}

/** Handle direction: -1 = left/top edge, 1 = right/bottom edge, 0 = not on that axis. */
export interface Handle {
  sx: -1 | 0 | 1
  sy: -1 | 0 | 1
}

export const HANDLES: (Handle & { id: string; cursor: string })[] = [
  { id: 'nw', sx: -1, sy: -1, cursor: 'nwse-resize' },
  { id: 'n', sx: 0, sy: -1, cursor: 'ns-resize' },
  { id: 'ne', sx: 1, sy: -1, cursor: 'nesw-resize' },
  { id: 'e', sx: 1, sy: 0, cursor: 'ew-resize' },
  { id: 'se', sx: 1, sy: 1, cursor: 'nwse-resize' },
  { id: 's', sx: 0, sy: 1, cursor: 'ns-resize' },
  { id: 'sw', sx: -1, sy: 1, cursor: 'nesw-resize' },
  { id: 'w', sx: -1, sy: 0, cursor: 'ew-resize' },
]

/**
 * Resizes a (possibly rotated) rect by dragging a handle; the opposite side/corner stays fixed in world space.
 * `delta` is the pointer movement in design px. Returns the new unrotated rect.
 */
export function resizeRect(
  start: Rect,
  rotation: number,
  handle: Handle,
  delta: Point,
  opts: { keepAspect: boolean; minSize: number },
): Rect {
  const local = rotate(delta, -rotation)
  let w = start.width + handle.sx * local.x
  let h = start.height + handle.sy * local.y

  if (opts.keepAspect && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height
    if (handle.sx !== 0 && handle.sy !== 0) {
      // Corner: follow whichever axis moved proportionally further.
      const scale = Math.max(w / start.width, h / start.height)
      w = start.width * scale
      h = start.height * scale
    } else if (handle.sx !== 0) h = w / ratio
    else w = h * ratio
  }

  w = Math.max(opts.minSize, w)
  h = Math.max(opts.minSize, h)
  if (opts.keepAspect && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height
    if (w / h > ratio) h = w / ratio
    else w = h * ratio
  }

  // Keep the fixed point (opposite the handle) where it was.
  const c = center(start)
  const fixedLocal = { x: (-handle.sx * start.width) / 2, y: (-handle.sy * start.height) / 2 }
  const fixedWorld = rotate(fixedLocal, rotation)
  const newFixedLocal = { x: (-handle.sx * w) / 2, y: (-handle.sy * h) / 2 }
  const offset = rotate(newFixedLocal, rotation)
  // Edge handles keep the perpendicular axis centred.
  const cx = c.x + fixedWorld.x - offset.x
  const cy = c.y + fixedWorld.y - offset.y
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h }
}

/** Angle in degrees from the rect centre to a point, with 0° pointing up. */
export function angleTo(rect: Rect, p: Point): number {
  const c = center(rect)
  return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90
}

export function roundRect(r: Rect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
}
