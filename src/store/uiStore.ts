import { create } from 'zustand'

export type Selection =
  | { kind: 'none' }
  | { kind: 'layer'; id: string }
  /** Two or more layers (Shift/Ctrl+click, Ctrl+A); one layer is always 'layer'. */
  | { kind: 'layers'; ids: string[] }
  | { kind: 'video' }
  | { kind: 'split'; frame: number }

/** The selected layers (none, one or several). */
export function selectedLayerIds(sel: Selection): string[] {
  return sel.kind === 'layer' ? [sel.id] : sel.kind === 'layers' ? sel.ids : []
}

/** A selection of these layers: none, one ('layer') or several ('layers'). */
export function layersSelection(ids: readonly string[]): Selection {
  const unique = [...new Set(ids)]
  return unique.length === 0
    ? { kind: 'none' }
    : unique.length === 1
      ? { kind: 'layer', id: unique[0]! }
      : { kind: 'layers', ids: unique }
}

/** Shift/Ctrl+click: adds the layer to the selection, or takes it out. */
export function toggleLayer(sel: Selection, id: string): Selection {
  const ids = selectedLayerIds(sel)
  return layersSelection(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
}

export interface NoticeAction {
  label: string
  run: () => void
}

export interface Notice {
  id: number
  text: string
  tone: 'info' | 'warn'
  action?: NoticeAction
}

interface UiState {
  selection: Selection
  showZoneGuides: boolean
  select: (selection: Selection) => void
  toggleZoneGuides: () => void
  /** Increments to ask the text property field to take focus (double-click on a text layer). */
  textFocusRequest: number
  requestTextFocus: () => void
  /** Stage zoom as a multiple of "canvas fits" (1 = fit). */
  stageZoom: number
  setStageZoom: (zoom: number) => void
  /** Timeline zoom as a multiple of "whole video fits" (1 = fit). */
  timelineZoom: number
  setTimelineZoom: (zoom: number) => void
  exportOpen: boolean
  setExportOpen: (open: boolean) => void
  templatesOpen: boolean
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void
  setTemplatesOpen: (open: boolean) => void
  /** Editing without a video ("Start with an empty canvas"), so the home screen gives way to the editor. */
  blankCanvas: boolean
  setBlankCanvas: (blankCanvas: boolean) => void
  notice: Notice | null
  /** A message at the top. With an action ("Undo"), it stays longer; warnings stay until closed. */
  notify: (text: string, tone?: 'info' | 'warn', action?: NoticeAction) => void
  dismissNotice: () => void
}

export const useUiStore = create<UiState>()((set) => ({
  selection: { kind: 'none' },
  showZoneGuides: false,
  select: (selection) => set({ selection }),
  toggleZoneGuides: () => set((s) => ({ showZoneGuides: !s.showZoneGuides })),
  textFocusRequest: 0,
  requestTextFocus: () => set((s) => ({ textFocusRequest: s.textFocusRequest + 1 })),
  stageZoom: 1,
  setStageZoom: (zoom) => set({ stageZoom: Math.min(16, Math.max(1, zoom)) }),
  timelineZoom: 1,
  setTimelineZoom: (zoom) => set({ timelineZoom: Math.min(2000, Math.max(1, zoom)) }),
  exportOpen: false,
  setExportOpen: (exportOpen) => set({ exportOpen }),
  templatesOpen: false,
  shortcutsOpen: false,
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setTemplatesOpen: (templatesOpen) => set({ templatesOpen }),
  blankCanvas: false,
  setBlankCanvas: (blankCanvas) => set({ blankCanvas }),
  notice: null,
  notify: (text, tone = 'info', action) =>
    set((s) => ({ notice: { id: (s.notice?.id ?? 0) + 1, text, tone, ...(action ? { action } : {}) } })),
  dismissNotice: () => set({ notice: null }),
}))
