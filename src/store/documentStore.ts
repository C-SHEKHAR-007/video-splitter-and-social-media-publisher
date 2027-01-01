import { create } from 'zustand'
import type { Project } from '@/models/project'
import { useEditorStore } from './editorStore'

interface DocumentState {
  /** Where the project was last saved or opened from; null for a new project. */
  filePath: string | null
  /** The project's workspace folder (holds filePath, source/, exports/); null until it has one. */
  projectDir: string | null
  /** The project object as last saved (identity comparison: immer shares unchanged objects). */
  savedProject: Project | null
  /** Why the last automatic save failed (full disk, drive unplugged); null when saving works. */
  saveError: string | null
  /** `projectDir` defaults to the current one. */
  markSaved: (filePath: string, project: Project, projectDir?: string | null) => void
  markNew: (project: Project) => void
}

/** File-level state: not undoable, not part of the project (PLAN §11). */
export const useDocumentStore = create<DocumentState>()((set) => ({
  filePath: null,
  projectDir: null,
  savedProject: null,
  saveError: null,
  markSaved: (filePath, project, projectDir) =>
    set((s) => ({
      filePath,
      savedProject: project,
      projectDir: projectDir === undefined ? s.projectDir : projectDir,
    })),
  markNew: (project) => set({ filePath: null, projectDir: null, savedProject: project }),
}))

export function isDirty(): boolean {
  const project = useEditorStore.getState().project
  const saved = useDocumentStore.getState().savedProject
  return saved !== project && JSON.stringify(saved) !== JSON.stringify(project)
}

export function useIsDirty(): boolean {
  const project = useEditorStore((s) => s.project)
  const saved = useDocumentStore((s) => s.savedProject)
  return saved !== project
}
