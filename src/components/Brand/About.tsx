import { useEffect, type CSSProperties } from 'react'
import { X } from 'lucide-react'
import { DEVELOPER } from '@shared/developer'
import { platform } from '@/platform'
import { BrandLogo } from './Logo'
import { SOCIAL_COLOR } from './brand'
import { SocialIcon } from './SocialIcon'

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const { version, versions } = platform.appInfo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-black/60 backdrop-blur-sm"
      data-testid="about-dialog"
      onClick={onClose}
    >
      <div
        className="glow-border relative flex w-[380px] animate-dialog-in flex-col items-center gap-3 rounded-xl bg-panel p-6 shadow-2xl shadow-black/60"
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
        <BrandLogo size={168} />
        <p className="text-[15px] font-semibold" data-testid="about-version">
          Reel Studio {version && `v${version}`}
        </p>
        <p className="text-center text-muted">
          Split videos into parts, with your own frame, layout and overlays. Everything stays on this
          computer.
        </p>
        <div className="mt-1 w-full border-t border-line/70 pt-4 text-center" data-testid="about-developer">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-accent">
            {DEVELOPER.role}
          </p>
          <p className="mt-1 text-[15px] font-semibold tracking-tight">{DEVELOPER.name}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {DEVELOPER.links.map((l) => (
              <button
                key={l.kind}
                type="button"
                title={`${l.label}: ${l.url.replace(/^mailto:/, '')}`}
                aria-label={l.label}
                data-testid={`about-link-${l.kind}`}
                className="group inline-flex h-9 w-9 items-center justify-center rounded-full border border-line/80 bg-app/60 text-muted transition-all hover:-translate-y-0.5 hover:border-[var(--brand)] hover:text-[var(--brand)] hover:shadow-[0_0_16px_-2px_var(--brand)]"
                style={{ '--brand': SOCIAL_COLOR[l.kind] } as CSSProperties}
                onClick={() => void platform.publishing.openExternal(l.url)}
              >
                <SocialIcon kind={l.kind} />
              </button>
            ))}
          </div>
        </div>
        <p className="font-mono text-[11px] text-faint">
          Electron {versions.electron} · Chromium {versions.chrome.split('.')[0]} · Node {versions.node}
        </p>
      </div>
    </div>
  )
}
