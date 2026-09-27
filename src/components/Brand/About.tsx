import { useEffect } from 'react'
import { X } from 'lucide-react'
import { platform } from '@/platform'
import { BrandLogo } from './Logo'

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const { version, versions } = platform.appInfo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      data-testid="about-dialog"
      onClick={onClose}
    >
      <div
        className="relative flex w-[360px] flex-col items-center gap-3 rounded-xl border border-line bg-panel p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Close"
          className="absolute right-3 top-3 text-muted hover:text-fg"
          onClick={onClose}
        >
          <X size={16} />
        </button>
        <BrandLogo size={200} />
        <p className="text-[15px] font-semibold" data-testid="about-version">
          Reel Studio {version && `v${version}`}
        </p>
        <p className="text-center text-muted">
          Split videos into parts, with your own frame, layout and overlays. Everything stays on this
          computer.
        </p>
        <p className="font-mono text-[11px] text-faint">
          Electron {versions.electron} · Chromium {versions.chrome.split('.')[0]} · Node {versions.node}
        </p>
      </div>
    </div>
  )
}
