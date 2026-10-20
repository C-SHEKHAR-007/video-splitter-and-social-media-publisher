import { even } from '@/utils/math'
import { MAX_CANVAS, MIN_CANVAS, type Size } from './geometry'

export type CanvasPreset = 'original' | '9:16' | '16:9' | '1:1' | '4:5' | 'custom'

export const CANVAS_PRESETS: { id: CanvasPreset; label: string; size: Size | null }[] = [
  { id: 'original', label: 'Original', size: null },
  { id: '9:16', label: '9:16', size: { width: 1080, height: 1920 } },
  { id: '16:9', label: '16:9', size: { width: 1920, height: 1080 } },
  { id: '1:1', label: '1:1', size: { width: 1080, height: 1080 } },
  { id: '4:5', label: '4:5', size: { width: 1080, height: 1350 } },
]

/** Even sizes within limits. Oversized frames (e.g. 5.3K video) shrink proportionally, keeping the aspect ratio. */
export function normalizeCanvasSize(size: Size): Size {
  const shrink = Math.min(1, MAX_CANVAS / Math.max(size.width, size.height))
  const clamp = (v: number) => Math.min(MAX_CANVAS, Math.max(MIN_CANVAS, even(v * shrink)))
  return { width: clamp(size.width), height: clamp(size.height) }
}

/** The size a preset gives for a source video ("original" = the video's own size). */
export function presetSize(preset: CanvasPreset, source: Size | null, current: Size): Size {
  if (preset === 'original') return normalizeCanvasSize(source ?? current)
  if (preset === 'custom') return normalizeCanvasSize(current)
  return CANVAS_PRESETS.find((p) => p.id === preset)!.size!
}
