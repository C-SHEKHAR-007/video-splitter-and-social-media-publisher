import { create, useStore } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { temporal, type TemporalState } from 'zundo'
import { presetSize, type CanvasPreset } from '@/models/canvasPresets'
import type { Insets, Size } from '@/models/geometry'
import { fitVideo, withAspect, type VideoFitMode } from '@/layout/videoFit'
import type { ExportSettings } from '@/models/export'
import type { ImageAsset, Layer } from '@/models/layer'
import {
  createEmptyProject,
  DEFAULT_SAFE_AREA,
  type Background,
  type Project,
  type SourceVideo,
  type VideoFrame,
} from '@/models/project'
import type { Template } from '@/models/template'
import type { PartMeta } from '@/models/timeline'
import { checkSplit, minPartFrames, remapMeta, splitDragRange, type SplitCheck } from '@/services/parts'
import { createId } from '@/utils/ids'
import { layersSelection, selectedLayerIds, useUiStore } from './uiStore'
import { adaptLayers } from '@/layout/adaptLayers'
import { layerRect } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'

type LayerPatch = Partial<Omit<Layer, 'id' | 'type'>> & Record<string, unknown>

interface EditorState {
  project: Project
  newProject: () => void
  /** Replaces the whole project (open / restore). Clears undo history. */
  loadProject: (project: Project) => void
  setProjectName: (name: string) => void
  /** Replaces the source; splits and part names belong to the old video, so they are cleared. */
  setSource: (source: SourceVideo) => void
  /** Points the project at a moved/renamed copy of its video, keeping splits that still fit. */
  relinkSource: (source: SourceVideo) => void
  addLayer: (layer: Layer, asset?: ImageAsset) => void
  updateLayer: (id: string, patch: LayerPatch) => void
  removeLayer: (id: string) => void
  duplicateLayer: (id: string) => string | null
  /** Several layers at once (one undo step each). Locked layers aren't moved. */
  removeLayers: (ids: readonly string[]) => void
  duplicateLayers: (ids: readonly string[]) => string[]
  moveLayersBy: (ids: readonly string[], dx: number, dy: number) => void
  /** Adds pasted layers (new ids) and the image assets they use; returns the new ids. */
  pasteLayers: (layers: readonly Layer[], assets: readonly ImageAsset[]) => string[]
  /** Moves a layer to a new z-index (0 = bottom). */
  moveLayer: (id: string, toIndex: number) => void
  addAsset: (asset: ImageAsset) => void
  /** Sets the background; an image asset passed along is added in the same undo step. */
  setBackground: (background: Background, asset?: ImageAsset) => void
  setVideoFrame: (frame: Partial<VideoFrame>) => void
  /** Places the video by a fit mode (fit / fill / 1:1 pixels), centred. */
  fitVideoFrame: (mode: VideoFitMode) => void
  /** Changes the output frame; the video is re-fitted into it. */
  setCanvasSize: (preset: CanvasPreset, custom?: Size) => void
  setSafeAreaEnabled: (enabled: boolean) => void
  setSafeArea: (insets: Partial<Insets>) => void
  resetSafeArea: () => void
  /** Adds a split at a frame if every resulting part stays ≥ 1 s. */
  addSplit: (frame: number) => SplitCheck
  removeSplit: (frame: number) => void
  /** Moves a split, clamped between its neighbours; part metadata moves with it. Returns the final frame. */
  moveSplit: (from: number, to: number) => number
  /** Replaces all splits (auto-split). */
  setSplits: (frames: number[]) => void
  setPartMeta: (startFrame: number, patch: PartMeta) => void
  setExportSettings: (patch: Partial<ExportSettings>) => void
  /** Replaces the design (canvas, video position, layers, assets) with a template's; keeps video and splits. */
  applyTemplate: (template: Template) => void
}

/** Drops assets no layer or background references. */
function pruneAssets(p: Project): void {
  const used = new Set(p.layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : [])))
  if (p.canvas.background.type === 'image') used.add(p.canvas.background.assetId)
  for (const id of Object.keys(p.assets)) if (!used.has(id)) delete p.assets[id]
}

/** The project document. Every change here is undoable (PLAN §11). */
export const useEditorStore = create<EditorState>()(
  temporal(
    immer((set, get) => ({
      project: createEmptyProject(),
      newProject: () =>
        set((s) => {
          s.project = createEmptyProject()
        }),
      loadProject: (project) => {
        set((s) => {
          s.project = project
        })
        useEditorStore.temporal.getState().clear()
      },
      setProjectName: (name) =>
        set((s) => {
          s.project.name = name
        }),
      setSource: (source) =>
        set((s) => {
          s.project.source = source
          s.project.splits = []
          s.project.partMeta = {}
          if (s.project.name === 'Untitled') s.project.name = fileStem(source.path)
          // "Original" canvases adopt the video's size; then the video is fitted into the canvas.
          if (s.project.canvas.preset === 'original')
            Object.assign(s.project.canvas, presetSize('original', source, s.project.canvas))
          s.project.videoFrame = fitVideo(source, s.project.canvas, 'fit')
        }),
      relinkSource: (source) =>
        set((s) => {
          s.project.source = source
          s.project.videoFrame = withAspect(s.project.videoFrame, source)
          s.project.splits = s.project.splits.filter((f) => f < source.frameCount)
          s.project.partMeta = remapMeta(s.project.partMeta, s.project.splits)
        }),
      addLayer: (layer, asset) =>
        set((s) => {
          if (asset) s.project.assets[asset.id] = asset
          s.project.layers.push(layer)
        }),
      updateLayer: (id, patch) =>
        set((s) => {
          const layer = s.project.layers.find((l) => l.id === id)
          if (layer) Object.assign(layer, patch)
          pruneAssets(s.project)
        }),
      removeLayer: (id) =>
        set((s) => {
          // Nothing to remove: no change (an empty undo step would wipe Redo).
          if (!s.project.layers.some((l) => l.id === id)) return
          s.project.layers = s.project.layers.filter((l) => l.id !== id)
          pruneAssets(s.project)
        }),
      duplicateLayer: (id) => {
        const source = get().project.layers.find((l) => l.id === id)
        if (!source) return null
        const copy = {
          ...structuredClone(source),
          id: createId(),
          name: `${source.name} copy`,
          x: source.x + 24,
          y: source.y + 24,
        }
        set((s) => {
          const index = s.project.layers.findIndex((l) => l.id === id)
          s.project.layers.splice(index + 1, 0, copy)
        })
        return copy.id
      },
      removeLayers: (ids) =>
        set((s) => {
          const gone = new Set(ids)
          if (!s.project.layers.some((l) => gone.has(l.id))) return
          s.project.layers = s.project.layers.filter((l) => !gone.has(l.id))
          pruneAssets(s.project)
        }),
      duplicateLayers: (ids) => {
        const wanted = new Set(ids)
        const sources = get().project.layers.filter((l) => wanted.has(l.id))
        const copies = sources.map((l) => ({
          ...structuredClone(l),
          id: createId(),
          name: `${l.name} copy`,
          x: l.x + 24,
          y: l.y + 24,
        }))
        set((s) => {
          // Each copy right above its original, in the same order.
          sources.forEach((src, i) => {
            const index = s.project.layers.findIndex((l) => l.id === src.id)
            s.project.layers.splice(index + 1, 0, copies[i]!)
          })
        })
        return copies.map((c) => c.id)
      },
      moveLayersBy: (ids, dx, dy) =>
        set((s) => {
          const wanted = new Set(ids)
          for (const l of s.project.layers)
            if (wanted.has(l.id) && !l.locked) {
              l.x = Math.round(l.x + dx)
              l.y = Math.round(l.y + dy)
            }
        }),
      pasteLayers: (layers, assets) => {
        const fresh = layers.map((l) => ({ ...structuredClone(l), id: createId() }))
        set((s) => {
          for (const a of assets) if (!s.project.assets[a.id]) s.project.assets[a.id] = structuredClone(a)
          s.project.layers.push(...fresh)
        })
        return fresh.map((l) => l.id)
      },
      moveLayer: (id, toIndex) =>
        set((s) => {
          const from = s.project.layers.findIndex((l) => l.id === id)
          if (from < 0) return
          const [layer] = s.project.layers.splice(from, 1)
          const to = Math.max(0, Math.min(s.project.layers.length, toIndex))
          s.project.layers.splice(to, 0, layer!)
        }),
      addAsset: (asset) =>
        set((s) => {
          s.project.assets[asset.id] = asset
        }),
      setBackground: (background, asset) =>
        set((s) => {
          if (asset) s.project.assets[asset.id] = asset
          s.project.canvas.background = background
          pruneAssets(s.project)
        }),
      setVideoFrame: (frame) =>
        set((s) => {
          Object.assign(s.project.videoFrame, frame)
        }),
      fitVideoFrame: (mode) =>
        set((s) => {
          if (s.project.source) s.project.videoFrame = fitVideo(s.project.source, s.project.canvas, mode)
        }),
      setCanvasSize: (preset, custom) =>
        set((s) => {
          const size = presetSize(preset, s.project.source, custom ?? s.project.canvas)
          s.project.canvas.preset = preset
          s.project.canvas.width = size.width
          s.project.canvas.height = size.height
          if (s.project.source) s.project.videoFrame = fitVideo(s.project.source, size, 'fit')
        }),
      setSafeAreaEnabled: (enabled) =>
        set((s) => {
          s.project.canvas.safeAreaEnabled = enabled
        }),
      setSafeArea: (insets) =>
        set((s) => {
          Object.assign(s.project.canvas.safeArea, insets)
        }),
      resetSafeArea: () =>
        set((s) => {
          s.project.canvas.safeArea = { ...DEFAULT_SAFE_AREA }
        }),
      addSplit: (frame) => {
        const { source, splits } = get().project
        if (!source) return { ok: false, reason: 'Import a video first' }
        const check = checkSplit(splits, frame, source.frameCount, minPartFrames(source.fps))
        if (check.ok)
          set((s) => {
            s.project.splits = [...splits, frame].sort((a, b) => a - b)
          })
        return check
      },
      removeSplit: (frame) =>
        set((s) => {
          if (!s.project.splits.includes(frame)) return // no-op: no undo step
          s.project.splits = s.project.splits.filter((f) => f !== frame)
          s.project.partMeta = remapMeta(s.project.partMeta, s.project.splits)
        }),
      moveSplit: (from, to) => {
        const { source, splits } = get().project
        if (!source || !splits.includes(from)) return from
        const [lo, hi] = splitDragRange(splits, from, source.frameCount, minPartFrames(source.fps))
        const target = Math.round(Math.min(hi, Math.max(lo, to)))
        if (target === from || lo > hi) return from
        set((s) => {
          s.project.splits = s.project.splits.map((f) => (f === from ? target : f)).sort((a, b) => a - b)
          s.project.partMeta = remapMeta(s.project.partMeta, s.project.splits, { from, to: target })
        })
        return target
      },
      setSplits: (frames) =>
        set((s) => {
          s.project.splits = [...new Set(frames)].sort((a, b) => a - b)
          s.project.partMeta = remapMeta(s.project.partMeta, s.project.splits)
        }),
      setPartMeta: (startFrame, patch) =>
        set((s) => {
          const key = String(startFrame)
          const current = s.project.partMeta[key] ?? {}
          const changed = Object.entries(patch).some(
            ([k, v]) => (current as Record<string, unknown>)[k] !== (v || undefined),
          )
          if (!changed) return // no-op: no undo step
          s.project.partMeta[key] = { ...s.project.partMeta[key], ...patch }
          s.project.partMeta = remapMeta(s.project.partMeta, s.project.splits)
        }),
      setExportSettings: (patch) =>
        set((s) => {
          Object.assign(s.project.export, patch)
        }),
      applyTemplate: (template) =>
        set((s) => {
          const t = structuredClone(template)
          const size = presetSize(t.canvas.preset, s.project.source, t.canvas)
          // An "Original" template made on a video of another size: the design is fitted to this canvas
          // (layers keep their relative places, scaled), and the video is fitted afresh.
          const resized = size.width !== t.canvas.width || size.height !== t.canvas.height
          const layers = resized
            ? adaptLayers(
                {
                  layers: t.layers,
                  rects: t.layers.map((l) =>
                    layerRect(
                      l,
                      computeLayout(
                        {
                          source: s.project.source,
                          videoFrame: t.videoFrame ?? s.project.videoFrame,
                          canvas: t.canvas,
                        },
                        t.canvas.width,
                        t.canvas.height,
                      ),
                      t.canvas,
                    ),
                  ),
                  canvas: { width: t.canvas.width, height: t.canvas.height },
                  assets: [],
                },
                size,
                null,
              )
            : t.layers
          s.project.canvas = { ...t.canvas, ...size }
          if (s.project.source) {
            s.project.videoFrame =
              t.videoFrame && !resized
                ? withAspect(t.videoFrame, s.project.source)
                : fitVideo(s.project.source, size, 'fit')
          }
          s.project.layers = layers.map((l) => ({ ...l, id: createId() }))
          s.project.assets = t.assets
          pruneAssets(s.project)
        }),
    })),
    {
      limit: 200,
      partialize: (s) => ({ project: s.project }),
      // Setting identical content (e.g. a no-op commit) must not create an undo step.
      equality: (a, b) => a.project === b.project,
    },
  ),
)

// The selection follows the layers: after an undo, redo or delete it never points at a layer that is
// gone (Delete on such a selection would add an empty undo step and wipe Redo).
useEditorStore.subscribe((state, prev) => {
  if (state.project.layers === prev.project.layers) return
  const ui = useUiStore.getState()
  const ids = selectedLayerIds(ui.selection)
  if (!ids.length) return
  const live = ids.filter((id) => state.project.layers.some((l) => l.id === id))
  if (live.length !== ids.length) ui.select(layersSelection(live))
})

export type EditorHistory = TemporalState<Pick<EditorState, 'project'>>

export function useEditorHistory<T>(selector: (s: EditorHistory) => T): T {
  return useStore(useEditorStore.temporal, selector)
}

let beforeHistoryStep: (() => void) | null = null
/** What must close before an undo or redo (a run of arrow nudges still open; transactions.ts sets it). */
export function setBeforeHistoryStep(fn: (() => void) | null): void {
  beforeHistoryStep = fn
}

// From every Undo / Redo (keys, toolbar buttons): an open nudge run closes first, so the step undone is
// the one just made.
export const undo = () => {
  beforeHistoryStep?.()
  useEditorStore.temporal.getState().undo()
}
export const redo = () => {
  beforeHistoryStep?.()
  useEditorStore.temporal.getState().redo()
}

function fileStem(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  return name.replace(/\.[^.]+$/, '') || 'Untitled'
}
