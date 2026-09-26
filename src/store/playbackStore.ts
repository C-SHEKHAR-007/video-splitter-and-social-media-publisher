import { create } from 'zustand'

interface PlaybackState {
  currentFrame: number
  playing: boolean
  volume: number
  muted: boolean
  setCurrentFrame: (frame: number) => void
  setPlaying: (playing: boolean) => void
  setVolume: (volume: number) => void
  toggleMuted: () => void
}

/** High-frequency playback state. Never undoable (PLAN §11). */
export const usePlaybackStore = create<PlaybackState>()((set) => ({
  currentFrame: 0,
  playing: false,
  volume: 1,
  muted: false,
  setCurrentFrame: (currentFrame) => set({ currentFrame }),
  setPlaying: (playing) => set({ playing }),
  setVolume: (volume) => set({ volume }),
  toggleMuted: () => set((s) => ({ muted: !s.muted })),
}))
