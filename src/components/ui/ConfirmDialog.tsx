import { useEffect } from 'react'
import { answerConfirm, useConfirmStore } from '@/store/confirmStore'

export function ConfirmDialog() {
  const request = useConfirmStore((s) => s.request)

  useEffect(() => {
    if (!request) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answerConfirm(false)
      if (e.key === 'Enter') answerConfirm(true)
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [request])

  if (!request) return null
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50"
      data-testid="confirm-dialog"
    >
      <div
        role="alertdialog"
        aria-labelledby="confirm-title"
        className="w-[460px] max-w-[calc(100vw-32px)] rounded-lg border border-line bg-raised p-5 shadow-2xl"
      >
        <h2 id="confirm-title" className="mb-2 text-[15px] font-semibold">
          {request.title}
        </h2>
        <p className="mb-5 whitespace-pre-wrap break-words text-muted">{request.message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="h-8 rounded-md px-3 text-muted hover:bg-panel"
            onClick={() => answerConfirm(false)}
          >
            Cancel
          </button>
          {request.altLabel && (
            <button
              type="button"
              data-testid="confirm-alt"
              className="h-8 rounded-md border border-line px-3 hover:bg-panel"
              onClick={() => answerConfirm('alt')}
            >
              {request.altLabel}
            </button>
          )}
          <button
            type="button"
            data-testid="confirm-ok"
            autoFocus
            className={`h-8 rounded-md px-3 font-medium text-white ${request.tone === 'danger' ? 'bg-red-600' : 'bg-accent'}`}
            onClick={() => answerConfirm(true)}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
