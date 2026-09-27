import { create } from 'zustand'
import { platform } from '@/platform'
import { smooth } from '@/services/quietCuts'

interface Entry {
  state: 'loading' | 'ready' | 'none' | 'error'
  progress: number
  levels?: Uint8Array
  /** 0.4 s moving average, used to find pauses. */
  smoothed?: Float32Array
  perSecond?: number
}

/** Source loudness (waveform + quiet-point cuts), analysed once in the background. */
export const useAudioStore = create<{ byPath: Record<string, Entry> }>()(() => ({ byPath: {} }))

const set = (path: string, e: Partial<Entry>) =>
  useAudioStore.setState((s) => ({
    byPath: { ...s.byPath, [path]: { ...(s.byPath[path] ?? { state: 'loading', progress: 0 }), ...e } },
  }))

const pending = new Map<string, Promise<Entry>>()

export function ensureAudio(path: string): Promise<Entry> {
  const existing = useAudioStore.getState().byPath[path]
  if (existing && existing.state !== 'loading' && existing.state !== 'error') return Promise.resolve(existing)
  let job = pending.get(path)
  if (!job) {
    set(path, { state: 'loading', progress: 0 })
    job = platform
      .audioLevels(path, (progress) => set(path, { progress }))
      .then((result) => {
        if (!result) set(path, { state: 'none', progress: 1 })
        else
          set(path, {
            state: 'ready',
            progress: 1,
            levels: result.levels,
            perSecond: result.perSecond,
            smoothed: smooth(result.levels, 10),
          })
        return useAudioStore.getState().byPath[path]!
      })
      .catch(() => {
        set(path, { state: 'error' })
        return useAudioStore.getState().byPath[path]!
      })
      .finally(() => pending.delete(path))
    pending.set(path, job)
  }
  return job
}
