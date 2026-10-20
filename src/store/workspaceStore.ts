import { create } from 'zustand'

interface WorkspaceState {
  /** The workspace folder (from main); null until loaded. */
  root: string | null
  defaultRoot: string | null
  /** A video being copied into the project (shows a progress dialog). */
  copy: { name: string; fraction: number } | null
  historyOpen: boolean
  setHistoryOpen: (open: boolean) => void
}

/** Workspace UI state: not undoable, not part of the project. */
export const useWorkspaceStore = create<WorkspaceState>()((set) => ({
  root: null,
  defaultRoot: null,
  copy: null,
  historyOpen: false,
  setHistoryOpen: (historyOpen) => set({ historyOpen }),
}))
