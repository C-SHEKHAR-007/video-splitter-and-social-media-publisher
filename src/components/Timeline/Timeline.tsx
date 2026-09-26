import { useRef } from 'react'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { formatClock } from '@/utils/time'

/** Phase 2: a plain scrubber. Phase 4 replaces it with the ruler, zoom, and split markers. */
export function Timeline() {
  const source = useEditorStore((s) => s.project.source)
  const currentFrame = usePlaybackStore((s) => s.currentFrame)
  const barRef = useRef<HTMLDivElement>(null)

  if (!source) {
    return (
      <div
        className="flex h-24 items-center justify-center border-b border-line bg-app text-faint"
        data-testid="timeline"
      >
        No video loaded
      </div>
    )
  }

  const last = Math.max(1, source.frameCount - 1)
  const seekTo = (clientX: number) => {
    const bar = barRef.current
    if (!bar) return
    const { left, width } = bar.getBoundingClientRect()
    player.seekFrame(((clientX - left) / width) * last)
  }

  return (
    <div className="h-24 border-b border-line bg-app px-3 py-3" data-testid="timeline">
      <div className="mb-1 flex justify-between font-mono text-[11px] text-faint">
        <span>0:00</span>
        <span>{formatClock(source.duration)}</span>
      </div>
      <div
        ref={barRef}
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={currentFrame}
        className="relative h-10 cursor-pointer rounded bg-panel"
        onPointerDown={(e) => {
          player.pause()
          e.currentTarget.setPointerCapture(e.pointerId)
          seekTo(e.clientX)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) seekTo(e.clientX)
        }}
      >
        <div
          className="absolute inset-y-0 left-0 rounded-l bg-accent-soft"
          style={{ width: `${(currentFrame / last) * 100}%` }}
        />
        <div
          className="absolute inset-y-[-4px] w-0.5 bg-accent"
          style={{ left: `${(currentFrame / last) * 100}%` }}
        />
      </div>
    </div>
  )
}
