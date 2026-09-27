import type { Rect, Size } from '@/models/geometry'
import type { Anchor, Layer } from '@/models/layer'
import type { Layout } from './computeLayout'

/** Anchor rect in canvas px. `layout` must be computed at canvas size; null (no video) falls back to the canvas. */
export function anchorRect(anchor: Anchor, layout: Layout | null, canvas: Size): Rect {
  if (!layout || anchor === 'canvas') return { x: 0, y: 0, width: canvas.width, height: canvas.height }
  if (anchor === 'video') return layout.video
  return anchor === 'top-zone' ? layout.zones.top : layout.zones.bottom
}

/** Absolute, unrotated layer rect in canvas px. */
export function layerRect(layer: Layer, layout: Layout | null, canvas: Size): Rect {
  const origin = anchorRect(layer.anchor, layout, canvas)
  return { x: origin.x + layer.x, y: origin.y + layer.y, width: layer.width, height: layer.height }
}

/** New relative x/y that keep a layer where it is when its anchor changes. */
export function reanchor(
  layer: Layer,
  to: Anchor,
  layout: Layout | null,
  canvas: Size,
): { x: number; y: number } {
  const abs = layerRect(layer, layout, canvas)
  const origin = anchorRect(to, layout, canvas)
  return { x: abs.x - origin.x, y: abs.y - origin.y }
}
