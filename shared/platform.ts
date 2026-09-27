import type { Encoder, ExportBatch, KeyframeInfo, QueueEvent, QueueState, TestFrameRequest } from './export'
import type { AudioLevels } from './audio'
import type { EngineStatus } from './engine'
import type { MediaInfo } from './media'

export interface FileFilter {
  name: string
  extensions: string[]
}

export interface DirEntry {
  name: string
  path: string
  modifiedMs: number
}

export interface AppInfo {
  /** Reel Studio's own version (package.json). */
  version: string
  platform: string
  versions: { electron: string; chrome: string; node: string }
  /** Unpackaged build: E2E test hooks are installed. */
  dev: boolean
}

/**
 * The only way the renderer touches files, dialogs, or ffmpeg (PLAN §3).
 * Implemented by the preload script (window.reel); a mock implements it for tests.
 */
export interface Platform {
  appInfo: AppInfo
  openFile(opts: { title: string; filters: FileFilter[] }): Promise<string | null>
  saveFile(opts: { title: string; defaultName: string; filters: FileFilter[] }): Promise<string | null>
  pickFolder(opts: { title: string }): Promise<string | null>
  mediaUrl(path: string): string
  probe(path: string): Promise<MediaInfo>
  thumbnail(path: string, timeSec: number, width: number): Promise<string>
  readText(path: string): Promise<string>
  writeText(path: string, data: string): Promise<void>
  listDir(kind: 'templates' | 'autosave'): Promise<DirEntry[]>
  /** A file in the app's templates/autosave folder, by name; returns its path. */
  appFilePath(kind: 'templates' | 'autosave', name: string): Promise<string>
  deleteAppFile(kind: 'templates' | 'autosave', name: string): Promise<void>
  /** Whether ffmpeg/ffprobe can run, and which binaries are used. */
  engineStatus(): Promise<EngineStatus>
  /** Lets the user pick an ffmpeg/ffprobe binary; validated by running it. Returns the new status. */
  pickEngineBinary(kind: 'ffmpeg' | 'ffprobe'): Promise<EngineStatus>
  /** Project files the app was asked to open (command line, file manager), now and later. */
  onOpenFiles(cb: (paths: string[]) => void): () => void
  /** Keyframes of the source and whether it can be split without re-encoding (cached). */
  keyframes(path: string): Promise<KeyframeInfo>
  /**
   * A file dropped on the window: its path is taken from the File object in the preload (the page can't
   * invent a path), then authorised by kind.
   */
  dropFile(file: File): Promise<{ path: string; kind: 'video' | 'project' | 'image' | 'other' }>
  /** Loudness of the source audio (50 per second), decoded once and cached; null without audio. */
  audioLevels(path: string, onProgress: (fraction: number) => void): Promise<AudioLevels | null>
  /** Whether the preview needs a copy of this video (HEVC, HDR…) and whether one already exists. */
  previewStatus(path: string): Promise<PreviewStatus>
  /** Makes the preview copy; progress 0..1. Resolves with its path (or an error/cancel). */
  createPreview(path: string, onProgress: (fraction: number) => void): Promise<PreviewResult>
  cancelPreview(path: string): Promise<void>
  recentProjects(): Promise<string[]>
  addRecentProject(path: string): Promise<void>
  /** Encoders that passed a real test encode on this machine (libx264 first). */
  encoders(): Promise<Encoder[]>
  /** Measured speed (× realtime) at 1080×1920 Balanced, per working encoder; measured once per session. */
  encoderSpeeds(): Promise<Partial<Record<Encoder, number>>>
  outputInfo(dir: string): Promise<{ exists: boolean; writable: boolean; freeBytes: number | null }>
  /** File names in `outputDir` that already exist. */
  existingOutputs(outputDir: string, fileNames: string[]): Promise<string[]>
  submitExport(batch: ExportBatch): Promise<{ batchId: string }>
  cancelExport(batchId: string, jobId?: string): Promise<void>
  getQueueState(): Promise<QueueState>
  onQueueEvent(cb: (e: QueueEvent) => void): () => void
  openFolder(path: string): Promise<void>
  /** One frame through the real export pipeline, as a PNG data URL (PLAN §7.5). */
  renderTestFrame(req: TestFrameRequest): Promise<string>
}

export interface PreviewStatus {
  needed: boolean
  /** Existing preview copy, if any. */
  proxyPath: string | null
  reason: string | null
}

export interface PreviewResult {
  ok: boolean
  proxyPath: string | null
  cancelled?: boolean
  error?: string
}

export const MEDIA_SCHEME = 'reel-media'

export function mediaUrlFor(path: string): string {
  return `${MEDIA_SCHEME}://file/?p=${encodeURIComponent(path)}`
}
