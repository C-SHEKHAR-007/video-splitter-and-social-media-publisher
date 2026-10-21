import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 560,
  testId,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  testId?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid={testId}>
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        role="dialog"
        aria-label={typeof title === 'string' ? title : undefined}
        className="relative flex max-h-[85vh] flex-col rounded-xl border border-line bg-panel shadow-2xl"
        style={{ width }}
      >
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            className="ml-auto text-muted hover:text-fg"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>
  )
}

/** A panel sliding in from the right (Video, Job). */
export function SidePanel({
  onClose,
  children,
  width = 560,
  testId,
}: {
  onClose: () => void
  children: ReactNode
  width?: number
  testId?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40" data-testid={testId}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <aside
        className="absolute bottom-0 right-0 top-0 flex flex-col border-l border-line bg-panel shadow-2xl"
        style={{ width }}
      >
        {children}
      </aside>
    </div>
  )
}
