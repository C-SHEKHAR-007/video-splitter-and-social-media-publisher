import { create } from 'zustand'

export type Selection = { kind: 'none' } | { kind: 'layer'; id: string } | { kind: 'split'; frame: number }

interface UiState {
  selection: Selection
  showSafeArea: boolean
  showZoneGuides: boolean
  select: (selection: Selection) => void
  toggleSafeArea: () => void
  toggleZoneGuides: () => void
}

export const useUiStore = create<UiState>()((set) => ({
  selection: { kind: 'none' },
  showSafeArea: true,
  showZoneGuides: true,
  select: (selection) => set({ selection }),
  toggleSafeArea: () => set((s) => ({ showSafeArea: !s.showSafeArea })),
  toggleZoneGuides: () => set((s) => ({ showZoneGuides: !s.showZoneGuides })),
}))
