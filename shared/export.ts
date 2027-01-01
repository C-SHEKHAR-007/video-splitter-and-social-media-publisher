// Export contract between renderer and main (PLAN §7.4).
import type { FpsFraction } from './media'
import type { AfterExport } from './publishing'

export type Quality = 'fast' | 'balanced' | 'high'
export type Encoder = 'libx264' | 'h264_vaapi' | 'h264_nvenc'

/** How parts are made: re-encoded with the design, or copied straight from the source (fast split). */
export type ExportMode = 'reencode' | 'copy'

export interface KeyframeInfo {
  /** Frame numbers of the source's keyframes (fast split can only cut here). */
  keyframes: number[]
  /** Stream copy verified to keep every frame for this file. */
  copyable: boolean
  reason: string | null
  /**
   * Seconds the video stream starts after the file's start (an MKV whose audio starts first): keyframe
   * numbers count from the video's first frame, and a stream-copy seek must add this.
   */
  videoStartOffset?: number
  /** False when an MP4 can't hold the source's audio as it is (old cameras' formats): copy without sound. */
  audioCopyable?: boolean
}

/** Why a fast split can't keep the sound (`KeyframeInfo.audioCopyable` is false). */
export const AUDIO_NOT_COPYABLE =
  'An MP4 can’t hold this video’s sound without converting it. Turn off “Include audio” or use Re-encode.'

export interface ExportJobSpec {
  id: string
  partIndex: number
  /** "Part 3" — for the UI. */
  label: string
  startFrame: number
  /** Exclusive. */
  endFrame: number
  /** File name only (no directory); main joins it with the run folder. */
  fileName: string
  /** Index into ExportBatch.pngs for this part's composited frame PNG. */
  pngIndex: number
  /**
   * Its number among the project's included parts, and how many there are: what the design's
   * "Part {part}/{total}" shows, even when only some parts are exported. Absent in older runs.
   */
  partNumber?: number
  partTotal?: number
}

export interface ExportBatch {
  sourcePath: string
  /** The workspace project folder; main creates a new run folder in its exports/ for every batch. */
  projectDir: string
  projectName: string
  output: { width: number; height: number; fps: FpsFraction | null }
  /** Where the video goes, in output px (from computeLayout at the output size). */
  videoRect: { x: number; y: number; width: number; height: number }
  quality: Quality
  encoder: Encoder
  /** "copy": stream copy, no design, cuts on keyframes. */
  mode: ExportMode
  includeAudio: boolean
  audioFades: boolean
  jobs: ExportJobSpec[]
  pngs: Uint8Array[]
  /** Immutable project snapshot taken at submit time (serialized Project), kept for the record. */
  snapshot: unknown
  /** What publishing does with each finished part ("After export"); absent = nothing. */
  afterExport?: AfterExport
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
  /** 1-based ffmpeg attempt; failures are retried automatically up to MAX_ATTEMPTS. */
  attempt: number
  error?: string
}

export const MAX_ATTEMPTS = 3

export interface QueueState {
  batchId: string | null
  /** The run folder the parts are written to. */
  runDir: string | null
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
