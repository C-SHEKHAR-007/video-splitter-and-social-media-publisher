export interface ToolStatus {
  path: string
  ok: boolean
  /** First line of `-version`, e.g. "ffmpeg version 8.0.1 …". */
  version: string | null
}

export interface EngineStatus {
  ffmpeg: ToolStatus
  ffprobe: ToolStatus
}
