import { computeLayout, type Layout } from '@/layout/computeLayout'
import { anchorRect, layerRect } from '@/layout/anchors'
import type { Rect, Size } from '@/models/geometry'
import type { ImageAsset, Layer } from '@/models/layer'
import { useEditorStore } from '@/store/editorStore'

/*
 * Copy and paste of layers (PLAN rev 22), also between projects: the clipboard keeps the layers, where
 * they were on their canvas and the images they use. On a canvas of the same size a layer keeps its
 * place (pasted back into its own project, each paste steps 24 px so it doesn't hide the original). On
 * another size it keeps its relative place, scaled with the canvas, inside the canvas.
 */

export interface LayerClip {
  layers: Layer[]
  /** Where each layer was (absolute, canvas px). */
  rects: Rect[]
  canvas: Size
  assets: ImageAsset[]
}

const STEP = 24

let clip: LayerClip | null = null
/** Pastes back into the project the layers came from (offset each time). */
let pastesHere = 0

const layoutOf = () => {
  const p = useEditorStore.getState().project
  return { project: p, layout: computeLayout(p, p.canvas.width, p.canvas.height) }
}

/** Copies these layers of the open project; returns how many. */
export function copyLayers(ids: readonly string[]): number {
  const { project, layout } = layoutOf()
  const wanted = new Set(ids)
  const layers = project.layers.filter((l) => wanted.has(l.id))
  if (!layers.length) return 0
  const used = new Set(layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])))
  clip = {
    layers: structuredClone(layers),
    rects: layers.map((l) => layerRect(l, layout, project.canvas)),
    canvas: { width: project.canvas.width, height: project.canvas.height },
    assets: structuredClone(Object.values(project.assets).filter((a) => used.has(a.id))),
  }
  pastesHere = 0
  return layers.length
}

export function hasClip(): boolean {
  return clip !== null
}

/** Pastes the copied layers into the open project; returns their new ids (none when nothing was copied). */
export function pasteLayers(): string[] {
  if (!clip) return []
  const { project, layout } = layoutOf()
  const originalsHere = clip.layers.some((l) => project.layers.some((x) => x.id === l.id))
  const offset = originalsHere ? STEP * ++pastesHere : 0
  const layers = adaptLayers(clip, project.canvas, layout, offset)
  return useEditorStore.getState().pasteLayers(layers, clip.assets)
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
    const base = {
      ...copy,
      anchor: 'canvas' as const,
      x: round(rect.x),
      y: round(rect.y),
      width: round(w),
      height: round(h),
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
      ...(base.box
        ? { box: { ...base.box, padding: base.box.padding * s, radius: base.box.radius * s } }
        : {}),
    }
  })
}

/** Keeps a rect inside the canvas (a rect wider than the canvas starts at its left edge). */
function clampRect(r: Rect, canvas: Size): Rect {
  const x = r.width >= canvas.width ? 0 : Math.min(Math.max(0, r.x), canvas.width - r.width)
  const y = r.height >= canvas.height ? 0 : Math.min(Math.max(0, r.y), canvas.height - r.height)
  return { ...r, x, y }
}
