import { create } from 'zustand'
import { platform } from '@/platform'

export type PreviewState = 'checking' | 'direct' | 'creating' | 'ready' | 'error' | 'cancelled'

export interface PreviewEntry {
  state: PreviewState
  progress: number
  proxyPath: string | null
  /** Why a copy is needed, e.g. "HEVC" or "HDR (HLG)". */
  reason: string | null
  error?: string
}

interface PreviewStoreState {
  byPath: Record<string, PreviewEntry>
}

/**
 * Which file the preview streams for each source (PLAN §9): the original, or a preview copy for
 * formats Chromium can't play (HEVC, ProRes…) and HDR. Export always reads the original.
 */
export const usePreviewStore = create<PreviewStoreState>()(() => ({ byPath: {} }))

const patch = (path: string, p: Partial<PreviewEntry>) =>
  usePreviewStore.setState((s) => ({
    byPath: {
      ...s.byPath,
      [path]: {
        ...(s.byPath[path] ?? { state: 'checking', progress: 0, proxyPath: null, reason: null }),
        ...p,
      },
    },
  }))

async function makeCopy(path: string, reason: string | null): Promise<void> {
  patch(path, { state: 'creating', progress: 0, reason, error: undefined })
  try {
    const result = await platform.createPreview(path, (progress) => patch(path, { progress }))
    if (result.ok && result.proxyPath)
      patch(path, { state: 'ready', proxyPath: result.proxyPath, progress: 1 })
    else if (result.cancelled) patch(path, { state: 'cancelled' })
    else patch(path, { state: 'error', error: result.error || 'The preview copy could not be made.' })
  } catch (err) {
    patch(path, { state: 'error', error: err instanceof Error ? err.message : String(err) })
  }
}

/** Decides how to preview a source; starts a preview copy automatically when one is needed. */
export async function ensurePreview(path: string): Promise<void> {
  if (usePreviewStore.getState().byPath[path]) return
  patch(path, { state: 'checking' })
  try {
    const status = await platform.previewStatus(path)
    if (status.proxyPath)
      patch(path, { state: 'ready', proxyPath: status.proxyPath, reason: status.reason, progress: 1 })
    else if (status.needed) await makeCopy(path, status.reason)
    else patch(path, { state: 'direct' })
  } catch {
    patch(path, { state: 'direct' })
  }
}

/** The original turned out not to play after all (e.g. an unusual H.264 profile): make a copy. */
export function fallBackToCopy(path: string): void {
  const entry = usePreviewStore.getState().byPath[path]
  if (entry?.state === 'direct') void makeCopy(path, 'This file')
}

export function retryPreview(path: string): void {
  void makeCopy(path, usePreviewStore.getState().byPath[path]?.reason ?? null)
}

export function cancelPreview(path: string): void {
  void platform.cancelPreview(path)
}
