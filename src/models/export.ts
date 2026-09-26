export interface ExportSettings {
  resolution: '1080x1920' | '720x1280'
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
  resolution: '1080x1920',
  fps: 'source',
  quality: 'balanced',
  encoder: 'libx264',
  includeAudio: true,
  audioFades: true,
  filenamePattern: '{name}_part_{n:02}',
  outputDir: null,
  maxPartSeconds: null,
}
