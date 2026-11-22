import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Download, FlaskConical, Maximize2, Minus, Plus, Scissors } from 'lucide-react'
import { exportCurrentPart } from '@/services/exportActions'
import { TestFrameDialog } from '../TestFrame/TestFrameDialog'
import { computeParts, minPartFrames, splitDragRange } from '@/services/parts'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { frameToSeconds, secondsToFrame } from '@/utils/time'
import { AutoSplitButton } from './AutoSplit'
import { tickLabel, tickStep } from './ticks'
import { snapCut, splitAtPlayhead } from './timelineActions'

/** Alt-dragging a split snaps it to the quietest moment this close (seconds). */
const QUIET_SNAP_S = 2
import { Filmstrip } from './Filmstrip'
import { pauseFilmstrip } from '@/hooks/useThumbnail'
import { Waveform } from './Waveform'
import { ensureAudio, useAudioStore } from '@/store/audioStore'
import { quietestNear } from '@/services/quietCuts'
import { useKeyframeStore } from '@/store/keyframeStore'

const PAD = 12 // px each side of the track
// Brand colours first, then contrasting ones so neighbouring parts never match.
const PART_COLORS = ['#be4efc', '#276efd', '#02c9b6', '#f59e0b', '#1391fd', '#ec63f8']

export function Timeline() {
  const source = useEditorStore((s) => s.project.source)
  if (!source) {
    return (
      <div
        className="flex h-[140px] items-center justify-center border-b border-line bg-app text-faint"
        data-testid="timeline"
      >
        No video loaded
      </div>
    )
  }
  return <Track />
}

function Track() {
  const source = useEditorStore((s) => s.project.source)!
  const splits = useEditorStore((s) => s.project.splits)
  const partMeta = useEditorStore((s) => s.project.partMeta)
  const maxPart = useEditorStore((s) => s.project.export.maxPartSeconds)
  const currentFrame = usePlaybackStore((s) => s.currentFrame)
  const playing = usePlaybackStore((s) => s.playing)
  const zoom = useUiStore((s) => s.timelineZoom)
  const setZoom = useUiStore((s) => s.setTimelineZoom)
  const selection = useUiStore((s) => s.selection)
  const select = useUiStore((s) => s.select)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const pendingScroll = useRef<number | null>(null)
  useEffect(() => void ensureAudio(source.path), [source.path])
  const fastMode = useEditorStore((s) => s.project.export.mode === 'copy')
  const keyframes = useKeyframeStore((s) => (fastMode ? s.byPath[source.path]?.info?.keyframes : undefined))
  const [scrollLeft, setScrollLeft] = useState(0)
  const [testFrame, setTestFrame] = useState(false)

  const { fps, duration, frameCount } = source
  const parts = useMemo(
    () => computeParts(splits, frameCount, fps, partMeta),
    [splits, frameCount, fps, partMeta],
  )
  const fitPps = Math.max(1e-6, (width - PAD * 2) / duration)
  const pps = fitPps * zoom
  const contentWidth = duration * pps + PAD * 2
  const xOf = (seconds: number) => PAD + seconds * pps
  const frameX = (frame: number) => xOf(frameToSeconds(frame, fps))

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // Apply scroll after a zoom re-render so the time under the cursor stays put.
  useLayoutEffect(() => {
    if (pendingScroll.current !== null && scrollRef.current) {
      scrollRef.current.scrollLeft = pendingScroll.current
      pendingScroll.current = null
    }
  })

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !playing) return
    const x = frameX(currentFrame)
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - 40
  })

  // Ctrl/Cmd + wheel zooms around the cursor; a plain wheel scrolls horizontally.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const cursor = e.clientX - el.getBoundingClientRect().left
        const t = (el.scrollLeft + cursor - PAD) / pps
        const next = Math.min(2000, Math.max(1, zoom * Math.exp(-e.deltaY * 0.0025)))
        pendingScroll.current = PAD + t * fitPps * next - cursor
        setZoom(next)
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom, pps, fitPps, setZoom])

  const zoomBy = (factor: number) => {
    const el = scrollRef.current
    if (!el) return
    const t = frameToSeconds(currentFrame, fps)
    const next = Math.min(2000, Math.max(1, zoom * factor))
    pendingScroll.current = PAD + t * fitPps * next - el.clientWidth / 2
    setZoom(next)
  }

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!
    return (clientX - el.getBoundingClientRect().left + el.scrollLeft - PAD) / pps
  }

  const startSeek = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    player.pause()
    // Seeking keeps the layer (or video) being styled selected; only a selected split is let go.
    if (useUiStore.getState().selection.kind === 'split') select({ kind: 'none' })
    const seek = (clientX: number) => player.seekFrame(secondsToFrame(Math.max(0, timeAt(clientX)), fps))
    seek(e.clientX)
    pauseFilmstrip(true)
    const move = (ev: PointerEvent) => seek(ev.clientX)
    const up = () => {
      pauseFilmstrip(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const startMarkerDrag = (e: ReactPointerEvent, frame: number) => {
    if (e.button !== 0) return
    // A field being edited commits first (its own undo step), as on the stage.
    blurFields()
    e.stopPropagation()
    e.preventDefault()
    select({ kind: 'split', frame })
    let current = frame
    let moved = false
    const startX = e.clientX
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return
      if (!moved) beginTransaction()
      moved = true
      let target = secondsToFrame(Math.max(0, timeAt(ev.clientX)), fps)
      // Alt: to the quietest moment within 2 s (a pause); otherwise to the playhead within 6 px. In
      // fast-split mode, then to keyframes.
      const levels = ev.altKey && source ? useAudioStore.getState().byPath[source.path] : undefined
      if (ev.altKey && source?.hasAudio && !levels?.smoothed) void ensureAudio(source.path)
      const playhead = usePlaybackStore.getState().currentFrame
      if (levels?.smoothed && levels.perSecond)
        target = secondsToFrame(
          quietestNear(levels.smoothed, levels.perSecond, frameToSeconds(target, fps), QUIET_SNAP_S),
          fps,
        )
      else if (Math.abs(frameX(target) - frameX(playhead)) <= 6) target = playhead
      // Fast split: a keyframe inside the range it may move in (the clamp mustn't push it off one).
      const range = splitDragRange(
        useEditorStore.getState().project.splits,
        current,
        frameCount,
        minPartFrames(fps),
      )
      target = snapCut(target, range, current)
      current = useEditorStore.getState().moveSplit(current, target)
      select({ kind: 'split', frame: current })
    }
    pauseFilmstrip(true)
    const up = () => {
      pauseFilmstrip(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) commitTransaction()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // Ticks for the visible range only.
  const step = tickStep(pps)
  const viewStart = Math.max(0, (scrollLeft - PAD) / pps)
  const viewEnd = Math.min(duration, viewStart + (width + PAD) / pps)
  const ticks: number[] = []
  for (let t = Math.floor(viewStart / step) * step; t <= viewEnd + step; t += step)
    if (t <= duration + 1e-9) ticks.push(Number(t.toFixed(3)))

  return (
    <div className="border-b border-line bg-app" data-testid="timeline">
      {testFrame && <TestFrameDialog onClose={() => setTestFrame(false)} />}
      <div className="flex h-8 items-center gap-1 border-b border-line px-2">
        <ToolButton label="Split at playhead (S)" testId="split-button" onClick={splitAtPlayhead}>
          <Scissors size={14} /> Split
        </ToolButton>
        <AutoSplitButton />
        <MaxLengthField value={maxPart} />
        <ToolButton
          label="Render this frame through the export pipeline and compare"
          testId="test-frame-button"
          onClick={() => setTestFrame(true)}
        >
          <FlaskConical size={14} /> Test frame
        </ToolButton>
        <ToolButton
          label="Export the part under the playhead"
          testId="export-part-button"
          onClick={() => void exportCurrentPart()}
        >
          <Download size={14} /> Export part
        </ToolButton>
        <span className="ml-2 text-faint" data-testid="part-count">
          {parts.length} {parts.length === 1 ? 'part' : 'parts'}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <ToolButton label="Zoom out" onClick={() => zoomBy(1 / 1.6)}>
            <Minus size={14} />
          </ToolButton>
          <ToolButton label="Fit whole video" onClick={() => setZoom(1)}>
            <Maximize2 size={13} />
          </ToolButton>
          <ToolButton label="Zoom in (Ctrl+wheel)" onClick={() => zoomBy(1.6)}>
            <Plus size={14} />
          </ToolButton>
        </div>
      </div>
      <div
        ref={scrollRef}
        className="relative h-[108px] overflow-x-auto overflow-y-hidden"
        data-testid="timeline-track"
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
      >
        <div
          className="relative h-full overflow-hidden"
          style={{ width: Math.max(contentWidth, width) }}
          onPointerDown={startSeek}
        >
          {/* Ruler */}
          <div className="absolute inset-x-0 top-0 h-6 cursor-pointer border-b border-line">
            {ticks.map((t) => (
              <div key={t} className="absolute bottom-0 h-2 w-px bg-faint" style={{ left: xOf(t) }}>
                <span className="absolute -top-3.5 left-1 whitespace-nowrap font-mono text-[10px] text-faint">
                  {tickLabel(t, step)}
                </span>
              </div>
            ))}
          </div>
          {/* Keyframes (fast split can only cut here) */}
          {keyframes && (
            <div className="pointer-events-none absolute inset-x-0 top-5 h-2" data-testid="keyframe-ticks">
              {keyframes.map((k) => (
                <div
                  key={k}
                  className="absolute top-0 h-2 w-px bg-brand-teal/80"
                  style={{ left: frameX(k) }}
                />
              ))}
            </div>
          )}
          {/* Filmstrip */}
          <div className="absolute inset-x-0 top-[26px] h-9">
            <Filmstrip
              path={source.path}
              duration={duration}
              xOf={xOf}
              pps={pps}
              pad={PAD}
              scrollLeft={scrollLeft}
              viewWidth={width}
              height={36}
            />
          </div>
          {/* Parts, with the audio waveform over them */}
          <div className="absolute inset-x-0 top-[66px] h-9">
            {parts.map((p) => {
              const over = maxPart !== null && p.duration > maxPart + 1e-6
              const left = frameX(p.startFrame)
              const w = Math.max(1, frameX(p.endFrame) - left - 1)
              const color = PART_COLORS[p.index % PART_COLORS.length]!
              return (
                <div
                  key={p.startFrame}
                  data-testid="part-block"
                  data-over={over}
                  data-excluded={p.excluded}
                  className="absolute top-0 flex h-full cursor-pointer items-center overflow-hidden rounded-sm px-1.5 text-[11px] font-medium"
                  style={{
                    left,
                    width: w,
                    background: p.excluded
                      ? 'repeating-linear-gradient(45deg,#2a2e37 0 6px,#1d2027 6px 12px)'
                      : `color-mix(in srgb, ${color} 28%, transparent)`,
                    boxShadow: over
                      ? 'inset 0 0 0 2px var(--color-warn)'
                      : `inset 3px 0 0 ${p.excluded ? '#5c6170' : color}`,
                    color: p.excluded ? 'var(--color-faint)' : 'var(--color-fg)',
                  }}
                  title={`${p.name}${p.excluded ? ' (excluded)' : ''}`}
                >
                  <span className="truncate">{p.excluded ? `${p.name} · excluded` : p.name}</span>
                </div>
              )
            })}
            <Waveform
              path={source.path}
              pps={pps}
              pad={PAD}
              scrollLeft={scrollLeft}
              width={width}
              height={36}
            />
          </div>
          {/* Split markers */}
          {splits.map((f) => {
            const selected = selection.kind === 'split' && selection.frame === f
            return (
              <div
                key={f}
                data-testid="split-marker"
                data-frame={f}
                className="group absolute top-0 h-full w-3 -translate-x-1/2 cursor-ew-resize"
                style={{ left: frameX(f) }}
                onPointerDown={(e) => startMarkerDrag(e, f)}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  useEditorStore.getState().removeSplit(f)
                  select({ kind: 'none' })
                }}
                title="Drag to move · double-click to remove"
              >
                <div
                  className={`absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 ${selected ? 'bg-fg' : 'bg-fg/70 group-hover:bg-fg'}`}
                />
                <div
                  className={`absolute left-1/2 top-0 h-2.5 w-2.5 -translate-x-1/2 rotate-45 ${selected ? 'bg-fg' : 'bg-fg/80'}`}
                />
              </div>
            )
          })}
          {/* Playhead */}
          <div
            className="pointer-events-none absolute top-0 h-full w-0.5 -translate-x-1/2 bg-brand-cyan"
            style={{ left: frameX(currentFrame) }}
            data-testid="playhead"
          >
            <div className="absolute -left-1 top-0 h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-brand-cyan" />
          </div>
        </div>
      </div>
    </div>
  )
}

function ToolButton({
  label,
  children,
  onClick,
  testId,
}: {
  label: string
  children: ReactNode
  onClick: () => void
  testId?: string
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      className="flex h-6 items-center gap-1 rounded px-1.5 text-[12px] text-muted hover:bg-raised hover:text-fg"
    >
      {children}
    </button>
  )
}

function MaxLengthField({ value }: { value: number | null }) {
  const setExportSettings = useEditorStore((s) => s.setExportSettings)
  return (
    <label
      className="ml-2 flex items-center gap-1 text-[12px] text-faint"
      title="Parts longer than this are flagged"
    >
      Max
      <input
        type="number"
        min={1}
        data-testid="max-part-seconds"
        placeholder="off"
        value={value ?? ''}
        // Typing "120" is one undo step, not three.
        onFocus={beginTransaction}
        onBlur={commitTransaction}
        onChange={(e) =>
          setExportSettings({
            maxPartSeconds: e.target.value === '' ? null : Math.max(1, Number(e.target.value)),
          })
        }
        className="h-6 w-14 rounded border border-line bg-panel px-1 font-mono text-fg focus:border-faint focus:outline-none"
      />
      s
    </label>
  )
}

/** Moves focus out of a text field so it commits its edit before a timeline gesture. */
function blurFields(): void {
  const el = document.activeElement
  if (el instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) el.blur()
}
