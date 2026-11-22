import { Loader2 } from 'lucide-react'
import { cancelPreview, retryPreview, usePreviewStore } from '@/store/previewStore'

/**
 * A banner at the top of the stage while a preview copy is made (or if it failed). It doesn't cover the
 * stage: the design can be worked on meanwhile (PLAN rev 22).
 */
export function PreviewStatus({ path }: { path: string }) {
  const entry = usePreviewStore((s) => s.byPath[path])
  if (!entry || entry.state === 'direct' || entry.state === 'ready') return null
  const reason = entry.reason ?? 'This video'

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4"
      data-testid="preview-status"
      data-state={entry.state}
    >
      <div className="pointer-events-auto w-[420px] max-w-full rounded-lg border border-line bg-panel/95 p-4 shadow-2xl backdrop-blur">
        {entry.state === 'checking' && (
          <p className="flex items-center gap-2 text-muted">
            <Loader2 size={15} className="animate-spin" /> Opening the video…
          </p>
        )}
        {entry.state === 'creating' && (
          <>
            <p className="mb-1 font-medium">Making a preview copy</p>
            <p className="mb-3 text-muted">
              {reason} video can&apos;t be shown directly, so a light copy is made once for the preview. You
              can work on the design meanwhile; the export still uses the original at full quality.
            </p>
            <div className="mb-2 h-1.5 overflow-hidden rounded bg-app">
              <div
                className="bg-brand-gradient h-full transition-[width]"
                style={{ width: `${Math.round(entry.progress * 100)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[12px] text-faint">
              <span data-testid="preview-progress">{Math.round(entry.progress * 100)}%</span>
              <button type="button" className="text-muted hover:text-fg" onClick={() => cancelPreview(path)}>
                Cancel
              </button>
            </div>
          </>
        )}
        {(entry.state === 'error' || entry.state === 'cancelled') && (
          <>
            <p className="mb-1 font-medium">
              {entry.state === 'error' ? 'The preview copy failed' : 'Preview copy cancelled'}
            </p>
            <p className="mb-3 break-words text-muted">
              {entry.state === 'error'
                ? entry.error
                : 'Without it the video can’t be shown here. You can still set split points by time and export.'}
            </p>
            <button
              type="button"
              className="bg-brand-gradient h-8 rounded-md px-3 font-medium text-white"
              onClick={() => retryPreview(path)}
            >
              Make preview copy
            </button>
          </>
        )}
      </div>
    </div>
  )
}
