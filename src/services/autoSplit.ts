import { ensureAudio } from '@/store/audioStore'
import { useEditorStore } from '@/store/editorStore'
import { ensureKeyframes, keyframesFor } from '@/store/keyframeStore'
import { frameToSeconds, secondsToFrame } from '@/utils/time'
import { snapSplitsToKeyframes } from './fastSplitRules'
import { autoSplitFrames, equalSplitFrames, keepWithinMax, minPartFrames, partsForMaxLength } from './parts'
import { sameProject } from './project/sameProject'
import { quietestNear } from './quietCuts'

export type AutoSplitMode = 'every' | 'parts' | 'max'

export interface AutoSplitResult {
  parts: number
  /** About how long each part is. */
  seconds: number
  /** Cuts moved to a pause. */
  moved: number
  /** "At most N seconds" with fast split: parts that are longer, as cuts can only be on keyframes. */
  tooLong: number
}

/**
 * Plans the cuts and replaces the project's splits. Listening to a long video's audio takes minutes:
 * if another project or video is open by then, nothing is changed (null).
 */
export async function autoSplit(opts: {
  mode: AutoSplitMode
  value: number
  /** Move cuts to the quietest moment within this many seconds; null: cut exactly. */
  quietWindow: number | null
}): Promise<AutoSplitResult | null> {
  const { mode, value, quietWindow } = opts
  const { source, export: settings } = useEditorStore.getState().project
  if (!source) return null
  const sameOpen = sameProject()
  const stillOpen = () => sameOpen() && useEditorStore.getState().project.source?.path === source.path
  const { fps, frameCount } = source
  const min = minPartFrames(fps)
  const count = mode === 'parts' ? Math.floor(value) : partsForMaxLength(frameCount, fps, value)
  let frames =
    mode === 'every' ? autoSplitFrames(frameCount, fps, value, min) : equalSplitFrames(frameCount, count)
  const planned = [...frames]
  const seconds = mode === 'every' ? value : frameToSeconds(frameCount, fps) / Math.max(1, frames.length + 1)
  const maxFrames = secondsToFrame(value, fps)

  const kf =
    settings.mode === 'copy' ? (keyframesFor(source.path) ?? (await ensureKeyframes(source.path))) : null
  let moved = 0
  if (quietWindow !== null && source.hasAudio) {
    // Move each cut to the quietest moment nearby (a pause), so parts don't start mid-sentence.
    const levels = await ensureAudio(source.path)
    if (levels.smoothed && levels.perSecond) {
      const candidates = kf?.keyframes.map((k) => frameToSeconds(k, fps))
      frames = frames.map((f) => {
        const t = quietestNear(
          levels.smoothed!,
          levels.perSecond!,
          frameToSeconds(f, fps),
          quietWindow,
          candidates,
        )
        const next = Math.min(frameCount - 1, secondsToFrame(t, fps))
        if (next !== f) moved++
        return next
      })
    }
  }
  if (!stillOpen()) return null
  // "At most N seconds": a cut moved to a pause must not make a part too long.
  if (mode === 'max' && moved) {
    const kept = keepWithinMax(planned, frames, frameCount, maxFrames)
    moved -= kept.filter((f, i) => f === planned[i] && frames[i] !== planned[i]).length
    frames = kept
  }
  if (kf) frames = snapSplitsToKeyframes(frames, kf.keyframes, frameCount, min)
  else
    frames = [...new Set(frames)]
      .sort((a, b) => a - b)
      .filter((f, i, all) => f >= min && frameCount - f >= min && (i === 0 || f - all[i - 1]! >= min))
  const bounds = [0, ...frames, frameCount]
  const tooLong = mode === 'max' ? bounds.filter((b, i) => i > 0 && b - bounds[i - 1]! > maxFrames).length : 0
  useEditorStore.getState().setSplits(frames)
  return { parts: frames.length + 1, seconds, moved, tooLong }
}
