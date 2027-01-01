import { normalizeCanvasSize } from '@/models/canvasPresets'
import type { Project } from '@/models/project'

/**
 * Fast split copies the source video untouched, so the project must not change the picture (PLAN rev. 4).
 * Returns why it can't be used; empty = eligible.
 */
export function fastSplitBlockers(project: Project): string[] {
  const { source, canvas, videoFrame: v, layers, export: e } = project
  if (!source) return ['Import a video first.']
  const reasons: string[] = []
  // "Original" can't be exactly the video's size when that is odd (853 × 479) or over the largest canvas: the
  // nearest canvas counts as untouched, with the video within a pixel or two of its edges.
  const own = normalizeCanvasSize(source)
  const slack = own.width === source.width && own.height === source.height ? 0 : 2
  const near = (a: number, b: number) => Math.abs(a - b) <= slack
  if (canvas.width !== own.width || canvas.height !== own.height)
    reasons.push(`The canvas must be the video's own size (Original, ${source.width} × ${source.height}).`)
  if (!near(v.x, 0) || !near(v.y, 0) || !near(v.width, canvas.width) || !near(v.height, canvas.height))
    reasons.push('The video must fill the canvas exactly (Video → Fit on an Original canvas).')
  const visible = layers.filter((l) => l.visible)
  if (visible.length)
    reasons.push(`Text and image layers can't be added without re-encoding (${visible.length} visible).`)
  if (e.outputScale !== 1) reasons.push('The export size must be 100%.')
  if (e.fps !== 'source') reasons.push('The frame rate must be the source frame rate.')
  if (source.hdr) reasons.push('HDR video is converted to standard colour, which needs re-encoding.')
  if (source.isVfr)
    reasons.push(
      'This video has a variable frame rate (common from phones): copying would lose frames at the cuts.',
    )
  return reasons
}

/** The nearest keyframe (a tie goes to the earlier one). */
export function nearestKeyframe(frame: number, keyframes: number[]): number {
  let best = keyframes[0] ?? 0
  for (const k of keyframes) if (Math.abs(k - frame) < Math.abs(best - frame)) best = k
  return best
}

/**
 * Moves each cut to its nearest keyframe. Two cuts reaching the same keyframe merge. If the nearest keyframe would
 * leave a part shorter than minFrames (e.g. right before the end), the nearest keyframe that doesn't is used instead.
 */
export function snapSplitsToKeyframes(
  splits: number[],
  keyframes: number[],
  frameCount: number,
  minFrames: number,
): number[] {
  const inside = keyframes.filter((k) => k > 0 && k < frameCount)
  const byDistance = (s: number) => [...inside].sort((a, b) => Math.abs(a - s) - Math.abs(b - s) || a - b)
  const out: number[] = []
  for (const s of [...splits].sort((a, b) => a - b)) {
    const prev = out.at(-1) ?? 0
    const [nearest] = byDistance(s)
    if (nearest === undefined || out.includes(nearest)) continue // merged into an existing cut
    const valid = (k: number) => k - prev >= minFrames && frameCount - k >= minFrames && !out.includes(k)
    const k = valid(nearest) ? nearest : byDistance(s).find(valid)
    if (k !== undefined) out.push(k)
  }
  return out.sort((a, b) => a - b)
}

export function offKeyframe(splits: number[], keyframes: number[]): number[] {
  const set = new Set(keyframes)
  return splits.filter((s) => !set.has(s))
}
