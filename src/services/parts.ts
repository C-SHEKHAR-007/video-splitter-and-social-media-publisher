import type { FpsFraction } from '@shared/media'
import type { Part, PartMeta } from '@/models/timeline'
import { frameToSeconds } from '@/utils/time'

/** Minimum part length (PLAN §8): 1 s, but never less than one frame. */
export function minPartFrames(fps: FpsFraction, seconds = 1): number {
  return Math.max(1, Math.round((seconds * fps.num) / fps.den))
}

/** Derives parts from sorted frame-number splits (PLAN §5). Numbering counts included parts only (fix P2). */
export function computeParts(
  splits: number[],
  frameCount: number,
  fps: FpsFraction,
  meta: Record<string, PartMeta>,
): Part[] {
  const bounds = [0, ...splits, frameCount]
  const parts: Part[] = []
  let exportNumber = 0
  for (let i = 0; i < bounds.length - 1; i++) {
    const startFrame = bounds[i]!
    const endFrame = bounds[i + 1]!
    const m = meta[String(startFrame)] ?? {}
    const excluded = Boolean(m.excluded)
    if (!excluded) exportNumber++
    const start = frameToSeconds(startFrame, fps)
    const end = frameToSeconds(endFrame, fps)
    parts.push({
      index: i,
      exportNumber: excluded ? null : exportNumber,
      startFrame,
      endFrame,
      start,
      end,
      duration: end - start,
      name: m.name?.trim() || `Part ${i + 1}`,
      excluded,
    })
  }
  return parts
}

export function includedCount(parts: Part[]): number {
  return parts.filter((p) => !p.excluded).length
}

/** The part containing a frame (the last part owns the final frame). */
export function partAt(parts: Part[], frame: number): Part | undefined {
  return parts.find((p) => frame >= p.startFrame && frame < p.endFrame) ?? parts.at(-1)
}

export function partIndexAt(splits: number[], frame: number): number {
  let i = 0
  while (i < splits.length && frame >= splits[i]!) i++
  return i
}

export type SplitCheck = { ok: true } | { ok: false; reason: string }

/** Can a split go at `frame`? Every resulting part must be at least `minFrames` long. */
export function checkSplit(
  splits: number[],
  frame: number,
  frameCount: number,
  minFrames: number,
  ignore?: number,
): SplitCheck {
  if (!Number.isInteger(frame)) return { ok: false, reason: 'Splits must be on a frame' }
  const others = splits.filter((s) => s !== ignore)
  if (others.includes(frame)) return { ok: false, reason: 'There is already a split here' }
  const prev = Math.max(0, ...others.filter((s) => s < frame))
  const next = Math.min(frameCount, ...others.filter((s) => s > frame))
  if (frame - prev < minFrames || next - frame < minFrames)
    return { ok: false, reason: 'Parts must be at least 1 second long' }
  return { ok: true }
}

/** The range a split can be dragged within, keeping both neighbouring parts ≥ minFrames. */
export function splitDragRange(
  splits: number[],
  frame: number,
  frameCount: number,
  minFrames: number,
): [number, number] {
  const others = splits.filter((s) => s !== frame)
  const prev = Math.max(0, ...others.filter((s) => s < frame))
  const next = Math.min(frameCount, ...others.filter((s) => s > frame))
  return [prev + minFrames, next - minFrames]
}

/** Splits every `seconds` (PLAN §8). A short final remainder (< minFrames) merges into the previous part. */
export function autoSplitFrames(
  frameCount: number,
  fps: FpsFraction,
  seconds: number,
  minFrames: number,
): number[] {
  if (seconds <= 0) return []
  const splits: number[] = []
  for (let k = 1; ; k++) {
    const frame = Math.round((k * seconds * fps.num) / fps.den)
    if (frame >= frameCount) break
    splits.push(frame)
  }
  while (splits.length && frameCount - splits.at(-1)! < minFrames) splits.pop()
  return splits
}

/** Keeps part metadata attached to its part when a split moves; drops entries for parts that no longer start anywhere. */
export function remapMeta(
  meta: Record<string, PartMeta>,
  splits: number[],
  moved?: { from: number; to: number },
): Record<string, PartMeta> {
  const starts = new Set(['0', ...splits.map(String)])
  const out: Record<string, PartMeta> = {}
  for (const [key, value] of Object.entries(meta)) {
    const k = moved && key === String(moved.from) ? String(moved.to) : key
    if (starts.has(k) && (value.name || value.excluded)) out[k] = value
  }
  return out
}
