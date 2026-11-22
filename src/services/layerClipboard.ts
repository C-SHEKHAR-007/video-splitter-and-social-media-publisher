import { adaptLayers, type LayerClip } from '@/layout/adaptLayers'
import { layerRect } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import { useEditorStore } from '@/store/editorStore'

/*
 * Copy and paste of layers (PLAN rev 22), also between projects: the clipboard keeps the layers, where
 * they were on their canvas and the images they use. On a canvas of the same size a layer keeps its
 * place (pasted back into its own project, each paste steps 24 px so it doesn't hide the original). On
 * another size it keeps its relative place, scaled with the canvas, inside the canvas.
 */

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

export { adaptLayers, type LayerClip }
