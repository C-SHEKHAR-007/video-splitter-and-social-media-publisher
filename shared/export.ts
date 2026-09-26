// Export queue contract between renderer and main (PLAN §7.4). Fleshed out in Phases 5–6.

export interface ExportJobSpec {
  id: string
  partIndex: number
  startFrame: number
  endFrame: number
  /** Index into ExportBatch.pngs for this part's composited frame PNG. */
  pngIndex: number
  outputPath: string
}

export interface ExportBatch {
  /** Immutable project snapshot taken at submit time (serialized Project). */
  snapshot: unknown
  jobs: ExportJobSpec[]
  pngs: Uint8Array[]
}

export type JobStatus = 'waiting' | 'rendering' | 'done' | 'error' | 'cancelled'

export interface JobState {
  id: string
  status: JobStatus
  progress: number // 0..1
  etaSeconds: number | null
  error?: string
}

export interface QueueState {
  batchId: string | null
  jobs: JobState[]
}

export type QueueEvent =
  { type: 'job'; batchId: string; job: JobState } | { type: 'batch-done'; batchId: string }
