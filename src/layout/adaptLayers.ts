import { anchorRect } from '@/layout/anchors'
import type { Layout } from '@/layout/computeLayout'
import type { Rect, Size } from '@/models/geometry'
import type { ImageAsset, Layer } from '@/models/layer'

/*
 * Fitting layers made on one canvas onto another (pure): pasted layers and templates applied to a canvas
 * of another size (PLAN rev 22). Same size: same place. Another size: the same relative place, sizes
 * scaled with the canvas, kept inside it.
 */

export interface LayerClip {
  layers: Layer[]
  /** Where each layer was (absolute, canvas px). */
  rects: Rect[]
  canvas: Size
  assets: ImageAsset[]
}

const round = (n: number) => Math.round(n)

/** The clip's layers fitted to a canvas (pure: tested on its own). */
export function adaptLayers(c: LayerClip, canvas: Size, layout: Layout | null, offset = 0): Layer[] {
  const same = c.canvas.width === canvas.width && c.canvas.height === canvas.height
  return c.layers.map((layer, i) => {
    const copy = structuredClone(layer)
    if (same) {
      // Same size: same place (its anchor too), stepped when pasted over the original.
      const moved = clampRect(
        { ...c.rects[i]!, x: c.rects[i]!.x + offset, y: c.rects[i]!.y + offset },
        canvas,
      )
      const origin = anchorRect(copy.anchor, layout, canvas)
      return { ...copy, x: round(moved.x - origin.x), y: round(moved.y - origin.y) }
    }
    const s = Math.min(canvas.width / c.canvas.width, canvas.height / c.canvas.height)
    const r = c.rects[i]!
    const cx = ((r.x + r.width / 2) / c.canvas.width) * canvas.width
    const cy = ((r.y + r.height / 2) / c.canvas.height) * canvas.height
    const w = Math.max(16, r.width * s)
    const h = Math.max(16, r.height * s)
    const rect = clampRect({ x: cx - w / 2 + offset, y: cy - h / 2 + offset, width: w, height: h }, canvas)
    return scaleLayer(copy, rect, s)
  })
}

/**
 * The project's own layers after its canvas changed size. Their size follows the canvas's short side, so
 * going 9:16 → 16:9 → 9:16 gives back what there was; the relative place and the anchor are kept. A layer
 * that was inside the canvas stays inside; one that hung over the edge still does.
 */
export function refitLayers(
  layers: readonly Layer[],
  rects: readonly Rect[],
  from: Size,
  to: Size,
  layout: Layout | null,
): Layer[] {
  const unit = Math.min(to.width, to.height) / Math.min(from.width, from.height)
  return layers.map((layer, i) => {
    const r = rects[i]!
    const inside = r.x >= 0 && r.y >= 0 && r.x + r.width <= from.width && r.y + r.height <= from.height
    const s = inside ? Math.min(unit, to.width / r.width, to.height / r.height) : unit
    const width = r.width * s
    const height = r.height * s
    const placed = {
      x: ((r.x + r.width / 2) / from.width) * to.width - width / 2,
      y: ((r.y + r.height / 2) / from.height) * to.height - height / 2,
      width,
      height,
    }
    const moved = scaleLayer(layer, inside ? clampRect(placed, to) : placed, s)
    if (layer.anchor === 'canvas') return moved
    const origin = anchorRect(layer.anchor, layout, to)
    return {
      ...moved,
      anchor: layer.anchor,
      x: round(moved.x - origin.x),
      y: round(moved.y - origin.y),
    }
  })
}

/** A layer at `rect` (canvas anchor), with its text size, outline, shadow and box scaled too. */
function scaleLayer(layer: Layer, rect: Rect, s: number): Layer {
  const base = {
    ...layer,
    anchor: 'canvas' as const,
    x: round(rect.x),
    y: round(rect.y),
    width: Math.max(1, round(rect.width)),
    height: Math.max(1, round(rect.height)),
  }
  if (base.type === 'image') return { ...base, radius: round(base.radius * s) }
  return {
    ...base,
    fontSize: Math.max(1, round(base.fontSize * s)),
    letterSpacing: base.letterSpacing * s,
    ...(base.stroke ? { stroke: { ...base.stroke, width: base.stroke.width * s } } : {}),
    ...(base.shadow
      ? {
          shadow: {
            ...base.shadow,
            blur: base.shadow.blur * s,
            offsetX: base.shadow.offsetX * s,
            offsetY: base.shadow.offsetY * s,
          },
        }
      : {}),
    ...(base.box ? { box: { ...base.box, padding: base.box.padding * s, radius: base.box.radius * s } } : {}),
  }
}

/** Keeps a rect inside the canvas (a rect wider than the canvas starts at its left edge). */
function clampRect(r: Rect, canvas: Size): Rect {
  const x = r.width >= canvas.width ? 0 : Math.min(Math.max(0, r.x), canvas.width - r.width)
  const y = r.height >= canvas.height ? 0 : Math.min(Math.max(0, r.y), canvas.height - r.height)
  return { ...r, x, y }
}
