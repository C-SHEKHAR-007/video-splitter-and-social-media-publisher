import { AlertCircle, CheckCircle2, Loader2, Magnet } from 'lucide-react'
import { offKeyframe, snapSplitsToKeyframes } from '@/services/fastSplitRules'
import { minPartFrames } from '@/services/parts'
import { useEditorStore } from '@/store/editorStore'
import { useKeyframeStore } from '@/store/keyframeStore'
import { useUiStore } from '@/store/uiStore'
import { useFastSplitErrors } from './useFastSplitErrors'

export function FastSplitStatus() {
  const project = useEditorStore((s) => s.project)
  const setSplits = useEditorStore((s) => s.setSplits)
  const notify = useUiStore((s) => s.notify)
  const errors = useFastSplitErrors()
  const source = project.source
  const entry = useKeyframeStore((s) => (source ? s.byPath[source.path] : undefined))
  const info = entry?.state === 'ready' ? entry.info : undefined
  const off = info ? offKeyframe(project.splits, info.keyframes) : []

  const snap = () => {
    if (!source || !info) return
    const next = snapSplitsToKeyframes(
      project.splits,
      info.keyframes,
      source.frameCount,
      minPartFrames(source.fps),
    )
    setSplits(next)
    notify(`Moved the cuts to keyframes (${next.length + 1} parts). Undo with Ctrl+Z.`)
  }

  const gop = info && info.keyframes.length > 1 && source ? source.duration / info.keyframes.length : null
  return (
    <div className="mb-2.5 rounded-md border border-line bg-raised p-2.5" data-testid="fast-split-status">
      {errors.length === 0 ? (
        <p className="flex items-center gap-2 text-emerald-400">
          <CheckCircle2 size={14} /> Ready for a fast split.
        </p>
      ) : (
        <ul className="space-y-1">
          {errors.map((e) => (
            <li key={e} className={`flex gap-2 ${e.startsWith('Checking') ? 'text-muted' : 'text-red-400'}`}>
              {e.startsWith('Checking') ? (
                <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" />
              ) : (
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
              )}
              <span>{e}</span>
            </li>
          ))}
        </ul>
      )}
      {off.length > 0 && (
        <button
          type="button"
          data-testid="snap-keyframes"
          className="bg-brand-gradient mt-2 flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium text-white"
          onClick={snap}
        >
          <Magnet size={13} /> Snap cuts to keyframes
        </button>
      )}
      {gop !== null && (
        <p className="mt-2 text-[11px] text-faint" data-testid="keyframe-spacing">
          Keyframes about every {gop < 10 ? gop.toFixed(1) : Math.round(gop)} s; new cuts snap to them (teal
          ticks on the timeline).
        </p>
      )}
    </div>
  )
}
