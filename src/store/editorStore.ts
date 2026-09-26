import { create, useStore } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { temporal, type TemporalState } from 'zundo'
import { createEmptyProject, type Project, type SourceVideo } from '@/models/project'

interface EditorState {
  project: Project
  newProject: () => void
  setProjectName: (name: string) => void
  /** Replaces the source; splits and part names belong to the old video, so they are cleared. */
  setSource: (source: SourceVideo) => void
}

/** The project document. Every change here is undoable (PLAN §11). */
export const useEditorStore = create<EditorState>()(
  temporal(
    immer((set) => ({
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
    })),
    { limit: 200, partialize: (s) => ({ project: s.project }) },
  ),
)

export function useEditorHistory<T>(selector: (s: TemporalState<Pick<EditorState, 'project'>>) => T): T {
  return useStore(useEditorStore.temporal, selector)
}

function fileStem(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  return name.replace(/\.[^.]+$/, '') || 'Untitled'
}
