// Export contract between renderer and main (PLAN §7.4).
import type { FpsFraction } from './media'

export type Quality = 'fast' | 'balanced' | 'high'
export type Encoder = 'libx264' | 'h264_vaapi' | 'h264_nvenc'

export interface ExportJobSpec {
  id: string
  partIndex: number
  /** "Part 3" — for the UI. */
  label: string
  startFrame: number
  /** Exclusive. */
  endFrame: number
  /** File name only (no directory); main joins it with the batch's outputDir. */
  fileName: string
  /** Index into ExportBatch.pngs for this part's composited frame PNG. */
  pngIndex: number
}

export interface ExportBatch {
  sourcePath: string
  outputDir: string
  output: { width: number; height: number; fps: FpsFraction | null }
  /** Where the video goes, in output px (from computeLayout at the output size). */
  videoRect: { x: number; y: number; width: number; height: number }
  quality: Quality
  encoder: Encoder
  includeAudio: boolean
  audioFades: boolean
  /** Replace files that already exist. */
  overwrite: boolean
  jobs: ExportJobSpec[]
  pngs: Uint8Array[]
  /** Immutable project snapshot taken at submit time (serialized Project), kept for the record. */
  snapshot: unknown
}

export type JobStatus = 'waiting' | 'rendering' | 'done' | 'error' | 'cancelled'

export interface JobState {
  id: string
  partIndex: number
  label: string
  outputPath: string
  status: JobStatus
  progress: number // 0..1
  etaSeconds: number | null
  durationSec: number
  error?: string
}

export interface QueueState {
  batchId: string | null
  outputDir: string | null
  running: boolean
  jobs: JobState[]
}

export type QueueEvent =
  { type: 'state'; state: QueueState } | { type: 'batch-done'; batchId: string; state: QueueState }

export interface TestFrameRequest {
  sourcePath: string
  frame: number
  output: { width: number; height: number }
  videoRect: { x: number; y: number; width: number; height: number }
  png: Uint8Array
}
