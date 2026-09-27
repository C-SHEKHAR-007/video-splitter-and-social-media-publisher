/** Smooths loudness with a moving average so a single quiet 20 ms blip doesn't count as a pause. */
export function smooth(levels: Uint8Array, radius: number): Float32Array {
  const out = new Float32Array(levels.length)
  let sum = 0
  let count = 0
  // Sliding window [i - radius, i + radius].
  for (let i = 0; i < Math.min(levels.length, radius); i++) {
    sum += levels[i]!
    count++
  }
  for (let i = 0; i < levels.length; i++) {
    const add = i + radius
    if (add < levels.length) {
      sum += levels[add]!
      count++
    }
    const drop = i - radius - 1
    if (drop >= 0) {
      sum -= levels[drop]!
      count--
    }
    out[i] = sum / count
  }
  return out
}

/** A spot must be at least this much quieter than the target (levels: 255 = 80 dB, so 19 ≈ 6 dB) to count as a pause. */
export const MIN_DROP = 19

/**
 * The quietest moment within ±windowSec of `targetSec` (PLAN rev. 4), so cuts land in pauses instead of mid-sentence.
 * Only a real pause counts: if nothing nearby is at least MIN_DROP quieter than the target, the target is kept.
 * With `candidates` (e.g. keyframe times for fast split) only those are considered. Returns seconds.
 */
export function quietestNear(
  smoothed: Float32Array,
  perSecond: number,
  targetSec: number,
  windowSec: number,
  candidates?: number[],
): number {
  const at = smoothed[Math.min(smoothed.length - 1, Math.max(0, Math.round(targetSec * perSecond)))] ?? 0
  const isPause = (bucket: number) => (smoothed[bucket] ?? Infinity) <= at - MIN_DROP
  const lo = Math.max(0, Math.floor((targetSec - windowSec) * perSecond))
  const hi = Math.min(smoothed.length - 1, Math.ceil((targetSec + windowSec) * perSecond))
  const score = (bucket: number) =>
    (smoothed[bucket] ?? Infinity) + Math.abs(bucket / perSecond - targetSec) * 0.01 // ties → nearer
  if (candidates) {
    const inWindow = candidates.filter((t) => Math.abs(t - targetSec) <= windowSec)
    if (!inWindow.length) return targetSec
    const quietest = inWindow.reduce((best, t) =>
      score(Math.round(t * perSecond)) < score(Math.round(best * perSecond)) ? t : best,
    )
    return isPause(Math.round(quietest * perSecond)) ? quietest : targetSec
  }
  if (hi < lo) return targetSec
  let best = lo
  for (let b = lo; b <= hi; b++) if (score(b) < score(best)) best = b
  if (!isPause(best)) return targetSec
  // Centre of the quiet valley: extend while it stays within 1 level of the minimum.
  let a = best
  let z = best
  while (a > lo && smoothed[a - 1]! <= smoothed[best]! + 1) a--
  while (z < hi && smoothed[z + 1]! <= smoothed[best]! + 1) z++
  return (a + z) / 2 / perSecond
}
