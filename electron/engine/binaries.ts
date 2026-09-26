/** ffmpeg/ffprobe come from PATH unless overridden (PLAN §12 Phase 8 adds a configured path). */
export function binaryPath(name: 'ffmpeg' | 'ffprobe'): string {
  const override = process.env[name === 'ffmpeg' ? 'REEL_FFMPEG' : 'REEL_FFPROBE']
  return override || name
}
