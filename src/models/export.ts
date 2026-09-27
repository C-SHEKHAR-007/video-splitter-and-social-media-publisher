import type { ExportMode } from '@shared/export'

export interface ExportSettings {
  /** Re-encode with the design, or fast split (stream copy, keyframe cuts, no design). */
  mode: ExportMode
  /** Output size = canvas size × this (1 = full size). */
  outputScale: number
  fps: 'source' | 30 | 60
  quality: 'fast' | 'balanced' | 'high'
  encoder: 'libx264' | 'h264_vaapi' | 'h264_nvenc'
  includeAudio: boolean
  /** 10 ms fade at part edges to avoid clicks. */
  audioFades: boolean
  filenamePattern: string
  outputDir: string | null
  /** Parts longer than this are flagged amber. */
  maxPartSeconds: number | null
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  mode: 'reencode',
  outputScale: 1,
  fps: 'source',
  quality: 'balanced',
  encoder: 'libx264',
  includeAudio: true,
  audioFades: true,
  filenamePattern: '{name}_part_{n:02}',
  outputDir: null,
  maxPartSeconds: null,
}

export const OUTPUT_SCALES = [
  { value: 1, label: '100%' },
  { value: 0.75, label: '75%' },
  { value: 2 / 3, label: '66.7%' },
  { value: 0.5, label: '50%' },
]
