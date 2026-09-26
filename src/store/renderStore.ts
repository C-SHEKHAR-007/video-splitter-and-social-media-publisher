import { create } from 'zustand'

interface RenderState {
  /** Text layers whose text doesn't fit their box in the current preview. */
  overflow: Record<string, boolean>
  setOverflow: (overflow: Record<string, boolean>) => void
}

export const useRenderStore = create<RenderState>()((set, get) => ({
  overflow: {},
  setOverflow: (overflow) => {
    const prev = get().overflow
    const same =
      Object.keys(prev).length === Object.keys(overflow).length &&
      Object.entries(overflow).every(([k, v]) => prev[k] === v)
    if (!same) set({ overflow })
  },
}))
