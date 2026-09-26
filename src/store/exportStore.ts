import { create } from 'zustand'
import type { QueueState } from '@shared/export'
import { platform } from '@/platform'

interface ExportState {
  queue: QueueState
  /** Set while the renderer prepares PNGs, before the batch reaches main. */
  preparing: string | null
  lastError: string | null
  setPreparing: (message: string | null) => void
  setError: (message: string | null) => void
}

const empty: QueueState = { batchId: null, outputDir: null, running: false, jobs: [] }

/** A mirror of the main-process queue (PLAN §11). Main is the source of truth. */
export const useExportStore = create<ExportState>()((set) => ({
  queue: empty,
  preparing: null,
  lastError: null,
  setPreparing: (preparing) => set({ preparing }),
  setError: (lastError) => set({ lastError }),
}))

/** Subscribes to queue events and fetches the current state (reconnects after a reload, fix A2). */
export function connectExportQueue(): () => void {
  const off = platform.onQueueEvent((e) => useExportStore.setState({ queue: e.state }))
  void platform.getQueueState().then((queue) => useExportStore.setState({ queue }))
  return off
}
