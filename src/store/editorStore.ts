import { create, useStore } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { temporal, type TemporalState } from 'zundo'
import type { Insets } from '@/models/geometry'
import type { ImageAsset, Layer } from '@/models/layer'
import {
  createEmptyProject,
  DEFAULT_SAFE_AREA,
  type Background,
  type Project,
  type SourceVideo,
  type VideoFrame,
} from '@/models/project'
import { createId } from '@/utils/ids'

type LayerPatch = Partial<Omit<Layer, 'id' | 'type'>> & Record<string, unknown>

interface EditorState {
  project: Project
  newProject: () => void
  setProjectName: (name: string) => void
  /** Replaces the source; splits and part names belong to the old video, so they are cleared. */
  setSource: (source: SourceVideo) => void
  addLayer: (layer: Layer, asset?: ImageAsset) => void
  updateLayer: (id: string, patch: LayerPatch) => void
  removeLayer: (id: string) => void
  duplicateLayer: (id: string) => string | null
  /** Moves a layer to a new z-index (0 = bottom). */
  moveLayer: (id: string, toIndex: number) => void
  addAsset: (asset: ImageAsset) => void
  setBackground: (background: Background) => void
  setVideoFrame: (frame: Partial<VideoFrame>) => void
  setSafeArea: (insets: Partial<Insets>) => void
  resetSafeArea: () => void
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
      setBackground: (background) =>
        set((s) => {
          s.project.canvas.background = background
          pruneAssets(s.project)
        }),
      setVideoFrame: (frame) =>
        set((s) => {
          Object.assign(s.project.videoFrame, frame)
        }),
      setSafeArea: (insets) =>
        set((s) => {
          Object.assign(s.project.canvas.safeArea, insets)
        }),
      resetSafeArea: () =>
        set((s) => {
          s.project.canvas.safeArea = { ...DEFAULT_SAFE_AREA }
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

export type EditorHistory = TemporalState<Pick<EditorState, 'project'>>

export function useEditorHistory<T>(selector: (s: EditorHistory) => T): T {
  return useStore(useEditorStore.temporal, selector)
}

export const undo = () => useEditorStore.temporal.getState().undo()
export const redo = () => useEditorStore.temporal.getState().redo()

function fileStem(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  return name.replace(/\.[^.]+$/, '') || 'Untitled'
}
