import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'
import { player } from '@/services/player'
import { nearestKeyframe } from '@/services/fastSplitRules'
import { keyframesFor } from '@/store/keyframeStore'

/** In fast-split mode cuts can only be on keyframes; elsewhere any frame is fine. */
/**
 * In fast-split mode, a cut goes to the nearest keyframe; given the range it may move in (between its
 * neighbours), only keyframes inside it count, and with none there it stays at `fallback`.
 */
export function snapCut(frame: number, range?: [number, number], fallback = frame): number {
  const { export: e, source } = useEditorStore.getState().project
  const kf = e.mode === 'copy' ? keyframesFor(source?.path) : null
  if (!kf) return frame
  const usable = kf.keyframes.filter((k) => k > 0 && (!range || (k >= range[0] && k <= range[1])))
  return usable.length ? nearestKeyframe(frame, usable) : fallback
}

export function splitAtPlayhead(): void {
  const frame = snapCut(usePlaybackStore.getState().currentFrame)
  const result = useEditorStore.getState().addSplit(frame)
  if (result.ok) useUiStore.getState().select({ kind: 'split', frame })
  else useUiStore.getState().notify(result.reason, 'warn')
}

/** Jumps the playhead to the previous/next split (or the start/end). */
export function jumpToSplit(direction: -1 | 1): void {
  const { source, splits } = useEditorStore.getState().project
  if (!source) return
  const frame = usePlaybackStore.getState().currentFrame
  const stops = [0, ...splits, source.frameCount - 1]
  const target = direction < 0 ? [...stops].reverse().find((s) => s < frame) : stops.find((s) => s > frame)
  player.pause()
  player.seekFrame(target ?? (direction < 0 ? 0 : source.frameCount - 1))
}
