import type { SpikeProgress, SpikeRequest, SpikeResult } from './dev'
import type { ExportBatch, QueueEvent, QueueState } from './export'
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
  platform: string
  versions: { electron: string; chrome: string; node: string }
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
  submitExport(batch: ExportBatch): Promise<{ batchId: string }>
  cancelExport(batchId: string, jobId?: string): Promise<void>
  getQueueState(): Promise<QueueState>
  onQueueEvent(cb: (e: QueueEvent) => void): () => void
  openFolder(path: string): Promise<void>
  /** Dev builds only. */
  dev?: {
    spikeExport(req: SpikeRequest, onProgress: (p: SpikeProgress) => void): Promise<SpikeResult>
    showInFolder(path: string): Promise<void>
  }
}

export const MEDIA_SCHEME = 'reel-media'

export function mediaUrlFor(path: string): string {
  return `${MEDIA_SCHEME}://file/?p=${encodeURIComponent(path)}`
}
