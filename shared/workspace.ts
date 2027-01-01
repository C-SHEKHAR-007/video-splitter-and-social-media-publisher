// The workspace: one folder the app owns, with a folder per project (PLAN revision 5).
//
//   <root>/projects/<name>/project.reelproj       the project, saved continuously
//   <root>/projects/<name>/source/<video>          a copy of the imported video (the original is never touched)
//   <root>/projects/<name>/exports/<date time>/    one folder per export run, holding the parts
//   <root>/projects/<name>/exports/<run>/.reel/    run.json (what was asked, what happened) + frame PNGs
//   <root>/projects/<name>/history.json            everything that happened to the project
import type { Encoder, ExportMode, JobStatus, Quality } from './export'
import type { FpsFraction } from './media'
import type { AfterExport } from './publishing'

export const PROJECT_FILE = 'project.reelproj'

export interface WorkspaceInfo {
  root: string
  /** Where the workspace lives when the user hasn't moved it. */
  defaultRoot: string
}

export interface WorkspaceProject {
  dir: string
  projectPath: string
  name: string
  modifiedMs: number
  /** File name of the copied video, if any. */
  sourceName: string | null
  runs: number
  lastRun: RunSummary | null
}

export type RunStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted'
export type RunJobStatus = JobStatus | 'interrupted'

export interface RunJob {
  id: string
  partIndex: number
  label: string
  startFrame: number
  /** Exclusive. */
  endFrame: number
  fileName: string
  /** Composited frame PNG in the run's .reel folder (re-encode only). */
  frameFile: string | null
  status: RunJobStatus
  /** ffmpeg runs so far, automatic retries included. */
  attempts: number
  durationSec: number
  error?: string
  /**
   * Its number among the project's included parts, and how many there are: what the design's
   * "Part {part}/{total}" shows, even when only some parts are exported. Absent in older runs.
   */
  partNumber?: number
  partTotal?: number
}

/** Everything needed to run (or re-run) an export exactly as it was asked for. */
export interface RunManifest {
  format: 'reel-studio-run'
  version: 1
  id: string
  createdAt: string
  finishedAt: string | null
  status: RunStatus
  projectName: string
  sourcePath: string
  /** How the video was read when its frames were numbered (absent before 1.0.1). */
  source?: { fps: FpsFraction; videoStart: number }
  mode: ExportMode
  output: { width: number; height: number; fps: FpsFraction | null }
  videoRect: { x: number; y: number; width: number; height: number }
  quality: Quality
  encoder: Encoder
  includeAudio: boolean
  audioFades: boolean
  /** "After export" as asked at submit; finished parts (also from a later Retry) go to publishing. */
  afterExport?: AfterExport
  jobs: RunJob[]
}

export interface RunSummary {
  dir: string
  id: string
  createdAt: string
  status: RunStatus
  mode: ExportMode
  total: number
  done: number
  /** Failed, cancelled or interrupted: what "Retry" would re-run. */
  unfinished: number
}

export type HistoryEventType =
  | 'created'
  | 'source-imported'
  | 'project-imported'
  | 'export-started'
  | 'export-finished'
  | 'export-retried'
  | 'export-interrupted'
  | 'publish-queued'
  | 'publish-scheduled'
  | 'published-facebook'
  | 'published-instagram'
  | 'publish-failed'
  | 'publish-skipped'

export interface HistoryEvent {
  at: string
  type: HistoryEventType
  message: string
  /** Run folder, for export events. */
  run?: string
}

export interface ProjectHistory {
  events: HistoryEvent[]
  runs: RunSummary[]
}

export interface CopyResult {
  ok: boolean
  path: string | null
  cancelled?: boolean
  error?: string
}
