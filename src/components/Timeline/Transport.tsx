import { useState, type ReactNode } from 'react'
import { Pause, Play, SkipBack, SkipForward, StepBack, StepForward, Volume2, VolumeX } from 'lucide-react'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { formatTimecode, frameToSeconds } from '@/utils/time'
import { jumpToSplit } from './timelineActions'

export function Transport() {
  const source = useEditorStore((s) => s.project.source)
  const { currentFrame, playing, muted, toggleMuted, rate } = usePlaybackStore()
  const current = source ? frameToSeconds(currentFrame, source.fps) : 0
  const disabled = !source

  return (
    <div className="flex h-11 items-center gap-1 px-3">
      <IconButton label="Previous split ([)" disabled={disabled} onClick={() => jumpToSplit(-1)}>
        <SkipBack size={16} />
      </IconButton>
      <IconButton label="Previous frame (←)" disabled={disabled} onClick={() => player.step(-1)}>
        <StepBack size={16} />
      </IconButton>
      <IconButton
        label={playing ? 'Pause (Space)' : 'Play (Space)'}
        disabled={disabled}
        primary
        onClick={() => player.togglePlay()}
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </IconButton>
      <IconButton label="Next frame (→)" disabled={disabled} onClick={() => player.step(1)}>
        <StepForward size={16} />
      </IconButton>
      <IconButton label="Next split (])" disabled={disabled} onClick={() => jumpToSplit(1)}>
        <SkipForward size={16} />
      </IconButton>
      <div className="mx-auto flex items-center font-mono text-[12px] tabular-nums">
        <span data-testid="timecode">{formatTimecode(current)}</span>
        <span className="text-faint">&nbsp;/ {formatTimecode(source?.duration ?? 0)}</span>
        <FrameField frame={currentFrame} max={source ? source.frameCount - 1 : 0} disabled={disabled} />
      </div>
      <select
        aria-label="Playback speed"
        title="Playback speed (L plays faster)"
        data-testid="playback-rate"
        value={rate}
        onChange={(e) => player.setRate(Number(e.target.value))}
        className="mr-1 h-7 rounded-md border border-line bg-panel px-1 font-mono text-[12px] text-fg"
      >
        {[0.25, 0.5, 1, 1.5, 2].map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
      <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMuted}>
        {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </IconButton>
    </div>
  )
}

/** Shows the current frame; type a number and press Enter to jump to it. */
function FrameField({ frame, max, disabled }: { frame: number; max: number; disabled: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = Number(draft)
    if (draft !== null && Number.isInteger(n) && n >= 0) player.seekFrame(Math.min(n, max))
    setDraft(null)
  }
  return (
    <label className="ml-3 flex items-center gap-1 text-faint">
      f
      <input
        aria-label="Go to frame"
        data-testid="frame-field"
        disabled={disabled}
        value={draft ?? String(frame)}
        onFocus={(e) => {
          setDraft(String(frame))
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setDraft(null)
            e.currentTarget.blur()
          }
        }}
        className="w-16 rounded border border-transparent bg-transparent px-1 text-fg hover:border-line focus:border-faint focus:bg-app focus:outline-none"
      />
    </label>
  )
}

function IconButton({
  label,
  children,
  disabled,
  primary,
  onClick,
}: {
  label: string
  children: ReactNode
  disabled?: boolean
  primary?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-md transition disabled:opacity-30 ${
        primary ? 'bg-fg text-app hover:brightness-90' : 'hover:bg-raised'
      }`}
    >
      {children}
    </button>
  )
}
