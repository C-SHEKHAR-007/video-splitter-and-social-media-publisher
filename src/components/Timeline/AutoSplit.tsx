import { useState } from 'react'
import { Wand2 } from 'lucide-react'
import { autoSplitFrames, minPartFrames } from '@/services/parts'
import { snapSplitsToKeyframes } from '@/services/fastSplitRules'
import { ensureKeyframes, keyframesFor } from '@/store/keyframeStore'
import { quietestNear } from '@/services/quietCuts'
import { ensureAudio, useAudioStore } from '@/store/audioStore'
import { frameToSeconds, secondsToFrame } from '@/utils/time'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'

const PRESETS = [60, 90, 180]

/** "Split every N seconds" (PLAN §8). Replaces existing splits after confirmation; undoable. */
export function AutoSplitButton() {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('120')
  const source = useEditorStore((s) => s.project.source)
  const existing = useEditorStore((s) => s.project.splits.length)
  const setSplits = useEditorStore((s) => s.setSplits)
  const notify = useUiStore((s) => s.notify)
  const [pending, setPending] = useState<number | null>(null)
  const [quiet, setQuiet] = useState(true)
  const [windowSec, setWindowSec] = useState(10)
  const [working, setWorking] = useState(false)
  const audio = useAudioStore((s) => (source ? s.byPath[source.path] : undefined))

  const apply = async (seconds: number) => {
    if (!source) return
    const min = minPartFrames(source.fps)
    const fast = useEditorStore.getState().project.export.mode === 'copy'
    let frames = autoSplitFrames(source.frameCount, source.fps, seconds, min)
    setWorking(true)
    const kf = fast ? (keyframesFor(source.path) ?? (await ensureKeyframes(source.path))) : null
    let moved = 0
    if (quiet && source.hasAudio) {
      // Move each cut to the quietest moment nearby (a pause), so parts don't start mid-sentence.
      const levels = await ensureAudio(source.path)
      if (levels.smoothed && levels.perSecond) {
        const candidates = kf?.keyframes.map((k) => frameToSeconds(k, source.fps))
        frames = frames.map((f) => {
          const t = quietestNear(
            levels.smoothed!,
            levels.perSecond!,
            frameToSeconds(f, source.fps),
            windowSec,
            candidates,
          )
          const next = Math.min(source.frameCount - 1, secondsToFrame(t, source.fps))
          if (next !== f) moved++
          return next
        })
      }
    }
    if (kf) frames = snapSplitsToKeyframes(frames, kf.keyframes, source.frameCount, min)
    else
      frames = [...new Set(frames)]
        .sort((a, b) => a - b)
        .filter(
          (f, i, all) => f >= min && source.frameCount - f >= min && (i === 0 || f - all[i - 1]! >= min),
        )
    setWorking(false)
    setSplits(frames)
    setOpen(false)
    setPending(null)
    notify(
      frames.length
        ? `Split into ${frames.length + 1} parts of about ${seconds} s${moved ? ` · ${moved} cut${moved === 1 ? '' : 's'} moved to a pause` : ''}`
        : `The video is shorter than ${seconds} s`,
    )
  }

  const choose = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 1) return
    if (existing > 0 && pending !== seconds) setPending(seconds)
    else void apply(seconds)
  }

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="auto-split-button"
        className="flex h-6 items-center gap-1 rounded px-1.5 text-[12px] text-muted hover:bg-raised hover:text-fg"
        onClick={() => {
          setOpen((o) => !o)
          setPending(null)
        }}
      >
        <Wand2 size={14} /> Auto-split
      </button>
      {open && (
        <div
          className="absolute bottom-8 left-0 z-20 w-64 rounded-md border border-line bg-raised p-3 shadow-xl"
          data-testid="auto-split-menu"
        >
          <p className="mb-2 text-muted">Split every…</p>
          <div className="mb-2 grid grid-cols-3 gap-1">
            {PRESETS.map((s) => (
              <button
                key={s}
                type="button"
                className="h-7 rounded border border-line bg-panel hover:border-faint"
                onClick={() => choose(s)}
              >
                {s} s
              </button>
            ))}
          </div>
          <div className="flex gap-1">
            <input
              type="number"
              min={1}
              data-testid="auto-split-seconds"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              className="h-7 w-full rounded border border-line bg-panel px-2 font-mono focus:border-faint focus:outline-none"
            />
            <button
              type="button"
              data-testid="auto-split-apply"
              className="bg-brand-gradient h-7 rounded px-3 text-white"
              onClick={() => choose(Number(custom))}
            >
              Apply
            </button>
          </div>
          {source?.hasAudio && (
            <div className="mt-2 border-t border-line pt-2">
              <label className="flex cursor-pointer items-center gap-1.5 text-muted">
                <input
                  type="checkbox"
                  data-testid="quiet-cuts"
                  className="accent-accent"
                  checked={quiet}
                  onChange={(e) => setQuiet(e.target.checked)}
                />
                Cut at the quietest moment within
                <select
                  aria-label="Search window"
                  value={windowSec}
                  onChange={(e) => setWindowSec(Number(e.target.value))}
                  className="h-6 rounded border border-line bg-panel px-1 text-fg"
                >
                  {[3, 5, 10, 20, 30].map((w) => (
                    <option key={w} value={w}>
                      ±{w} s
                    </option>
                  ))}
                </select>
              </label>
              <p className="mt-1 text-[11px] text-faint">
                Avoids cutting mid-sentence.
                {audio?.state === 'loading' &&
                  ` Listening to the audio… ${Math.round(audio.progress * 100)}%`}
              </p>
            </div>
          )}
          {working && <p className="mt-2 text-[12px] text-muted">Finding pauses…</p>}
          {pending !== null && (
            <div className="mt-2 rounded border border-warn/40 bg-warn/10 p-2 text-warn">
              Replace the {existing} existing split{existing === 1 ? '' : 's'}?
              <div className="mt-1.5 flex gap-1">
                <button
                  type="button"
                  data-testid="auto-split-confirm"
                  className="h-6 rounded bg-warn px-2 text-app"
                  onClick={() => void apply(pending)}
                >
                  Replace
                </button>
                <button
                  type="button"
                  className="h-6 rounded px-2 text-muted"
                  onClick={() => setPending(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
