import { Loader2 } from 'lucide-react'
import { platform } from '@/platform'
import { useWorkspaceStore } from '@/store/workspaceStore'

/** Shown while an imported video is copied into the project's folder. */
export function CopyProgress() {
  const copy = useWorkspaceStore((s) => s.copy)
  if (!copy) return null
  const percent = Math.round(copy.fraction * 100)
  return (
    <div
      className="fixed inset-0 z-[55] flex animate-overlay-in items-center justify-center bg-scrim/60 backdrop-blur-sm"
      data-testid="copy-progress"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="copy-title"
        className="w-[420px] animate-dialog-in rounded-xl border border-line/80 bg-panel p-5 shadow-2xl shadow-shade/60"
      >
        <h2 id="copy-title" className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
          <Loader2 size={15} className="animate-spin" /> Copying the video into the project
        </h2>
        <p className="mb-3 truncate text-muted" title={copy.name}>
          {copy.name} · your original file is not changed
        </p>
        <div className="mb-4 h-1.5 overflow-hidden rounded bg-app">
          <div className="bg-brand-gradient h-full transition-[width]" style={{ width: `${percent}%` }} />
        </div>
        <div className="flex items-center justify-between">
          <span className="font-mono text-[12px] text-faint">{percent}%</span>
          <button
            type="button"
            data-testid="copy-cancel"
            className="h-8 rounded-md px-3 text-muted hover:bg-panel"
            onClick={() => void platform.cancelCopy()}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
