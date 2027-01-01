import { useEffect, useRef } from 'react'
import { answerConfirm, keyAnswer, useConfirmStore } from '@/store/confirmStore'

export function ConfirmDialog() {
  const request = useConfirmStore((s) => s.request)
  const dialog = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!request) return
    const onKey = (e: KeyboardEvent) => {
      const onButton = e.target instanceof HTMLButtonElement && dialog.current?.contains(e.target) === true
      const answer = keyAnswer(e.key, onButton)
      if (answer) answerConfirm(answer)
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [request])

  if (!request) return null
  return (
    <div
      ref={dialog}
      className="fixed inset-0 z-[60] flex animate-overlay-in items-center justify-center bg-scrim/60 backdrop-blur-sm"
      data-testid="confirm-dialog"
      role="alertdialog"
      aria-modal="true"
    >
      <div
        role="alertdialog"
        aria-labelledby="confirm-title"
        className="w-[460px] max-w-[calc(100vw-32px)] animate-dialog-in rounded-xl border border-line/80 bg-panel p-5 shadow-2xl shadow-shade/60"
      >
        <h2 id="confirm-title" className="mb-2 text-[15px] font-semibold">
          {request.title}
        </h2>
        <p className="mb-5 whitespace-pre-wrap break-words text-muted">{request.message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="h-8 rounded-lg px-3 text-muted transition-colors hover:bg-fg/[0.06] hover:text-fg"
            onClick={() => answerConfirm(false)}
          >
            Cancel
          </button>
          {request.altLabel && (
            <button
              type="button"
              data-testid="confirm-alt"
              className="h-8 rounded-lg border border-line bg-raised/70 px-3 transition-colors hover:border-faint/70 hover:bg-raised"
              onClick={() => answerConfirm('alt')}
            >
              {request.altLabel}
            </button>
          )}
          <button
            type="button"
            data-testid="confirm-ok"
            autoFocus
            className={`h-8 rounded-lg px-3 font-medium text-white transition-all hover:brightness-110 ${request.tone === 'danger' ? 'bg-red-600 shadow-[0_4px_18px_-4px_rgba(220,38,38,0.6)]' : 'bg-brand-gradient shadow-[0_4px_18px_-4px_rgba(139,92,246,0.65)]'}`}
            onClick={() => answerConfirm(true)}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
