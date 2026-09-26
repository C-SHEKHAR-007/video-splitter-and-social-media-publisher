// Dev-only pipeline spike (PLAN §12 Phase 2). Not part of the product surface.

export interface SpikeRequest {
  sourcePath: string
  startFrame: number
  endFrame: number // exclusive
  videoRect: { x: number; y: number; width: number; height: number }
  framePng: Uint8Array
}

export interface SpikeProgress {
  fraction: number
  speed: number | null
}

export interface SpikeResult {
  ok: boolean
  outputPath: string
  elapsedMs: number
  durationSec: number
  error?: string
}
