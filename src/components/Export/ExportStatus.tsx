import { Loader2, X } from 'lucide-react'
import { platform } from '@/platform'
import { useExportStore } from '@/store/exportStore'

/** Compact progress in the top bar while an export runs. */
export function ExportStatus() {
  const queue = useExportStore((s) => s.queue)
  const preparing = useExportStore((s) => s.preparing)
  const rendering = queue.jobs.find((j) => j.status === 'rendering')
  const finished = queue.jobs.filter((j) => j.status === 'done').length

  if (preparing) {
    return (
      <span className="flex items-center gap-1.5 text-muted" data-testid="export-status">
        <Loader2 size={14} className="animate-spin" /> {preparing}
      </span>
    )
  }
  if (!queue.running) return null
  return (
    <span className="flex items-center gap-2 text-muted" data-testid="export-status">
      <Loader2 size={14} className="animate-spin text-accent" />
      {rendering ? `${rendering.label} · ${Math.round(rendering.progress * 100)}%` : 'Starting…'}
      <span className="text-faint">
        {finished}/{queue.jobs.length}
      </span>
      <button
        type="button"
        aria-label="Cancel export"
        title="Cancel export"
        className="hover:text-fg"
        onClick={() => queue.batchId && void platform.cancelExport(queue.batchId)}
      >
        <X size={14} />
      </button>
    </span>
  )
}
