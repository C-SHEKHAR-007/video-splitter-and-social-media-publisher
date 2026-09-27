import { create } from 'zustand'
import type { KeyframeInfo } from '@shared/export'
import { platform } from '@/platform'

interface Entry {
  state: 'loading' | 'ready' | 'error'
  info?: KeyframeInfo
  error?: string
}

/** Keyframes per source (for fast split), read once and cached in main. */
export const useKeyframeStore = create<{ byPath: Record<string, Entry> }>()(() => ({ byPath: {} }))

export async function ensureKeyframes(path: string): Promise<KeyframeInfo | null> {
  const existing = useKeyframeStore.getState().byPath[path]
  if (existing?.state === 'ready') return existing.info!
  if (existing?.state === 'loading') return null
  const set = (e: Entry) => useKeyframeStore.setState((s) => ({ byPath: { ...s.byPath, [path]: e } }))
  set({ state: 'loading' })
  try {
    const info = await platform.keyframes(path)
    set({ state: 'ready', info })
    return info
  } catch (err) {
    set({ state: 'error', error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

export function keyframesFor(path: string | undefined): KeyframeInfo | null {
  if (!path) return null
  const e = useKeyframeStore.getState().byPath[path]
  return e?.state === 'ready' ? e.info! : null
}
