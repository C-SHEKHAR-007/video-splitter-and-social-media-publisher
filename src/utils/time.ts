import type { FpsFraction } from '@shared/media'

export function fpsValue(fps: FpsFraction): number {
  return fps.num / fps.den
}

export function frameToSeconds(frame: number, fps: FpsFraction): number {
  return (frame * fps.den) / fps.num
}

/** Frame shown at time t. The epsilon absorbs float error at exact frame boundaries. */
export function secondsToFrame(seconds: number, fps: FpsFraction): number {
  return Math.max(0, Math.floor((seconds * fps.num) / fps.den + 1e-6))
}

/**
 * The frame that starts at a time a decoder reports. Those are rounded (to a microsecond, or a millisecond
 * in WebM/MKV), often to just before the frame's start, so the nearest frame is the one shown.
 */
export function nearestFrame(seconds: number, fps: FpsFraction): number {
  return Math.max(0, Math.round((seconds * fps.num) / fps.den))
}

/** Seek target for a frame: its midpoint, so the browser can't land on a neighbour (PLAN §8, fix F5). */
export function frameSeekTime(frame: number, fps: FpsFraction): number {
  return ((frame + 0.5) * fps.den) / fps.num
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** HH:MM:SS.mmm */
export function formatTimecode(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000))
  const ms = totalMs % 1000
  const totalSec = Math.floor(totalMs / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`
}

/** Compact clock for rulers and part ranges: M:SS, or H:MM:SS past an hour. */
export function formatClock(seconds: number): string {
  const totalSec = Math.max(0, Math.floor(seconds))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Human duration: "45s", "2m 30s", "1h 02m". */
export function formatDuration(seconds: number): string {
  const totalSec = Math.max(0, Math.round(seconds))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${pad(m)}m`
  if (m > 0) return `${m}m ${pad(s)}s`
  return `${s}s`
}
