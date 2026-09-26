import { DESIGN_HEIGHT, DESIGN_WIDTH, type Rect } from '@/models/geometry'
import type { Anchor, Layer } from '@/models/layer'
import type { Layout } from './computeLayout'

const CANVAS: Rect = { x: 0, y: 0, width: DESIGN_WIDTH, height: DESIGN_HEIGHT }

/** Anchor rect in design px. `layout` must be computed at 1080×1920; null (no video) falls back to the canvas. */
export function anchorRect(anchor: Anchor, layout: Layout | null): Rect {
  if (!layout || anchor === 'canvas') return CANVAS
  if (anchor === 'video') return layout.video
  return anchor === 'top-zone' ? layout.zones.top : layout.zones.bottom
}

/** Absolute, unrotated layer rect in design px. */
export function layerRect(layer: Layer, layout: Layout | null): Rect {
  const origin = anchorRect(layer.anchor, layout)
  return { x: origin.x + layer.x, y: origin.y + layer.y, width: layer.width, height: layer.height }
}

/** New relative x/y that keep a layer where it is when its anchor changes. */
export function reanchor(layer: Layer, to: Anchor, layout: Layout | null): { x: number; y: number } {
  const abs = layerRect(layer, layout)
  const origin = anchorRect(to, layout)
  return { x: abs.x - origin.x, y: abs.y - origin.y }
}
