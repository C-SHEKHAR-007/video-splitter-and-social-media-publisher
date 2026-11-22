import { useEffect, useState } from 'react'
import { Copy, X } from 'lucide-react'
import { useUiStore } from '@/store/uiStore'

/** How long a message stays: plain ones briefly, ones with an action (Undo) and warnings longer. */
const INFO_MS = 3000
const ACTION_MS = 8000
const WARN_MS = 12_000

export function Toast() {
  const notice = useUiStore((s) => s.notice)
  const dismiss = useUiStore((s) => s.dismissNotice)
  const [visible, setVisible] = useState<number | null>(null)
  // Which message the pointer is on: a message that vanished under it (Undo, Close) mustn't hold the next.
  const [hoveredId, setHoveredId] = useState<number | null>(null)
  const hovered = notice !== null && hoveredId === notice.id
  const [copied, setCopied] = useState<number | null>(null)
  const sticky = notice?.tone === 'warn'

  useEffect(() => {
    if (!notice) return
    const show = setTimeout(() => setVisible(notice.id), 0)
    return () => clearTimeout(show)
  }, [notice])

  // Pointing at it holds it (to read it, or reach Undo).
  useEffect(() => {
    if (!notice || hovered) return
    const hide = setTimeout(
      () => setVisible((v) => (v === notice.id ? null : v)),
      sticky ? WARN_MS : notice.action ? ACTION_MS : INFO_MS,
    )
    return () => clearTimeout(hide)
  }, [notice, sticky, hovered])

  if (!notice || visible !== notice.id) return null
  const interactive = Boolean(notice.action) || sticky
  return (
    <div
      role={notice.tone === 'warn' ? 'alert' : 'status'}
      data-testid="toast"
      onMouseEnter={() => setHoveredId(notice.id)}
      onMouseLeave={() => setHoveredId(null)}
      className={`${interactive ? '' : 'pointer-events-none'} fixed top-14 left-1/2 z-[70] flex max-w-[min(720px,calc(100vw-32px))] -translate-x-1/2 animate-toast-in items-center gap-2 rounded-xl border px-3.5 py-2.5 shadow-2xl shadow-shade/50 backdrop-blur-xl ${
        notice.tone === 'warn' ? 'border-warn/40 bg-panel/95 text-warn' : 'border-line/80 bg-panel/90 text-fg'
      }`}
    >
      <span className={`status-dot shrink-0 ${notice.tone === 'warn' ? 'text-warn' : 'text-ok'}`} />
      <span className="min-w-0 select-text break-words">{notice.text}</span>
      {notice.action && (
        <button
          type="button"
          data-testid="toast-action"
          className="ml-1 shrink-0 rounded-md border border-line px-2 py-0.5 text-[12px] font-semibold text-accent-fg hover:border-accent/50"
          onClick={() => {
            notice.action?.run()
            dismiss()
          }}
        >
          {notice.action.label}
        </button>
      )}
      {sticky && (
        <>
          <button
            type="button"
            aria-label="Copy the message"
            title={copied === notice.id ? 'Copied' : 'Copy the message'}
            className="shrink-0 rounded p-1 text-muted hover:text-fg"
            onClick={() => void navigator.clipboard?.writeText(notice.text).then(() => setCopied(notice.id))}
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            aria-label="Close"
            data-testid="toast-close"
            className="shrink-0 rounded p-1 text-muted hover:text-fg"
            onClick={dismiss}
          >
            <X size={13} />
          </button>
        </>
      )}
    </div>
  )
}
