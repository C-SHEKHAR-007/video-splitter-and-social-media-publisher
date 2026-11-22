import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Portal } from '../ui/Portal'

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
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center" data-testid={testId}>
        <div className="absolute inset-0 animate-overlay-in bg-scrim/60 backdrop-blur-sm" onClick={onClose} />
        <div
          role="dialog"
          aria-label={typeof title === 'string' ? title : undefined}
          className="relative flex max-h-[85vh] max-w-[calc(100vw-32px)] animate-dialog-in flex-col rounded-xl border border-line/80 bg-panel shadow-2xl shadow-shade/60"
          style={{ width }}
        >
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line/70 px-4">
            <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              className="ml-auto rounded-md p-1 text-muted transition-colors hover:bg-fg/[0.06] hover:text-fg"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          {footer && (
            <footer className="flex shrink-0 items-center gap-2 rounded-b-xl border-t border-line/70 bg-app/40 px-4 py-3">
              {footer}
            </footer>
          )}
        </div>
      </div>
    </Portal>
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
    <Portal>
      <div className="fixed inset-0 z-40" data-testid={testId}>
        <div
          className="absolute inset-0 animate-overlay-in bg-scrim/50 backdrop-blur-[2px]"
          onClick={onClose}
        />
        <aside
          role="dialog"
          className="absolute bottom-0 right-0 top-0 flex animate-drawer-in flex-col border-l border-line/80 bg-panel/95 shadow-2xl shadow-shade/60 backdrop-blur-xl"
          style={{ width }}
        >
          {children}
        </aside>
      </div>
    </Portal>
  )
}
