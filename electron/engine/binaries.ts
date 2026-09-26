import { readConfig } from './config'

/**
 * ffmpeg/ffprobe lookup (PLAN §12 Phase 8): an env override, then a path chosen in the app
 * (~/.reel-studio/config.json), then the command on PATH.
 */
export function binaryPath(name: 'ffmpeg' | 'ffprobe'): string {
  const env = process.env[name === 'ffmpeg' ? 'REEL_FFMPEG' : 'REEL_FFPROBE']
  if (env) return env
  const config = readConfig()
  const configured = name === 'ffmpeg' ? config.ffmpegPath : config.ffprobePath
  return configured || name
}
