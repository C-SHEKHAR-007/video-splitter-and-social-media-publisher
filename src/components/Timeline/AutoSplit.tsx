import { useState } from 'react'
import { Wand2 } from 'lucide-react'
import { autoSplit, type AutoSplitMode } from '@/services/autoSplit'
import { partsForMaxLength } from '@/services/parts'
import { useAudioStore } from '@/store/audioStore'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'

type Mode = AutoSplitMode

const MODES: Record<Mode, { label: string; presets: Array<[number, string]>; unit: string; start: string }> =
  {
    every: {
      label: 'Every N seconds',
      presets: [
        [60, '60 s'],
        [90, '90 s'],
        [180, '180 s'],
      ],
      unit: 's',
      start: '120',
    },
    parts: {
      label: 'Into N equal parts',
      presets: [
        [10, '10'],
        [27, '27'],
        [49, '49'],
      ],
      unit: 'parts',
      start: '10',
    },
    max: {
      label: 'At most N seconds each',
      presets: [
        [90, '≤ 90 s'],
        [180, '≤ 3 min'],
        [600, '≤ 10 min'],
      ],
      unit: 's',
      start: '180',
    },
  }

/**
 * Auto-split (PLAN §8): every N seconds, into N equal parts, or the fewest equal parts of at most N
 * seconds. Replaces existing splits after confirmation; undoable.
 */
export function AutoSplitButton() {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('every')
  const [custom, setCustom] = useState(MODES.every.start)
  const source = useEditorStore((s) => s.project.source)
  const existing = useEditorStore((s) => s.project.splits.length)
  const notify = useUiStore((s) => s.notify)
  const [pending, setPending] = useState<number | null>(null)
  const duration = source ? (source.frameCount * source.fps.den) / source.fps.num : 0
  const [quiet, setQuiet] = useState(true)
  const [windowSec, setWindowSec] = useState(10)
  const [working, setWorking] = useState(false)
  const audio = useAudioStore((s) => (source ? s.byPath[source.path] : undefined))

  const apply = async (value: number) => {
    if (working) return
    setWorking(true)
    try {
      const done = await autoSplit({ mode, value, quietWindow: quiet ? windowSec : null })
      if (!done) return // another project was opened meanwhile: its splits stay as they are
      const moved = done.moved ? ` · ${done.moved} cut${done.moved === 1 ? '' : 's'} moved to a pause` : ''
      if (done.tooLong)
        notify(
          `${done.tooLong} part${done.tooLong === 1 ? ' is' : 's are'} longer than ${value} s: a fast split can only cut on keyframes.`,
          'warn',
        )
      else
        notify(
          done.parts > 1
            ? `Split into ${done.parts} parts of about ${Math.round(done.seconds)} s${moved}`
            : mode === 'every'
              ? `The video is shorter than ${value} s`
              : 'It stays one part',
        )
    } finally {
      setWorking(false)
      setOpen(false)
      setPending(null)
    }
  }

  const choose = (value: number) => {
    if (working || !Number.isFinite(value) || value < 1) return
    if (mode === 'parts' && value < 2) return
    if (existing > 0 && pending !== value) setPending(value)
    else void apply(value)
  }
  // What the choice gives, before applying it.
  const hint = (() => {
    const v = Number(custom)
    if (!source || !Number.isFinite(v) || v < 1) return ''
    if (mode === 'parts')
      return `${Math.floor(v)} parts of about ${Math.round(duration / Math.max(1, Math.floor(v)))} s`
    if (mode === 'max') {
      const n = partsForMaxLength(source.frameCount, source.fps, v)
      return `${n} equal part${n === 1 ? '' : 's'} of about ${Math.round(duration / n)} s`
    }
    return ''
  })()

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
          <select
            aria-label="How to split"
            data-testid="auto-split-mode"
            value={mode}
            onChange={(e) => {
              const next = e.target.value as Mode
              setMode(next)
              setCustom(MODES[next].start)
              setPending(null)
            }}
            className="mb-2 h-7 w-full rounded border border-line bg-panel px-1.5 text-fg"
          >
            {(Object.keys(MODES) as Mode[]).map((m) => (
              <option key={m} value={m}>
                {MODES[m].label}
              </option>
            ))}
          </select>
          <div className="mb-2 grid grid-cols-3 gap-1">
            {MODES[mode].presets.map(([v, label]) => (
              <button
                key={v}
                type="button"
                className="h-7 rounded border border-line bg-panel hover:border-faint"
                onClick={() => choose(v)}
              >
                {label}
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
            <span className="flex items-center text-[11px] text-faint">{MODES[mode].unit}</span>
            <button
              type="button"
              data-testid="auto-split-apply"
              disabled={working}
              className="bg-brand-gradient h-7 rounded px-3 text-white disabled:opacity-40"
              onClick={() => choose(Number(custom))}
            >
              Apply
            </button>
          </div>
          {hint && (
            <p className="mt-1.5 text-[11px] text-muted" data-testid="auto-split-hint">
              {hint}
            </p>
          )}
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
