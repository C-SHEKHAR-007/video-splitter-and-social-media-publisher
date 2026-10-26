import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import type { ThemeChoice } from '@shared/theme'
import { useThemeStore } from '@/store/themeStore'

const OPTIONS: Array<{ choice: ThemeChoice; label: string; hint: string; icon: ReactNode }> = [
  { choice: 'dark', label: 'Dark', hint: 'The original look', icon: <Moon size={15} /> },
  { choice: 'light', label: 'Light', hint: 'Bright, for daylight', icon: <Sun size={15} /> },
  { choice: 'system', label: 'Match system', hint: 'Follows your desktop', icon: <Monitor size={15} /> },
]

/** The header's look switch: Dark, Light or Match system. */
export function ThemeMenu() {
  const choice = useThemeStore((s) => s.choice)
  const theme = useThemeStore((s) => s.theme)
  const choose = useThemeStore((s) => s.choose)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: globalThis.MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const pick = (next: ThemeChoice, e: MouseEvent) => {
    setOpen(false)
    // The new look spreads from the switch itself.
    const r = button.current?.getBoundingClientRect()
    void choose(
      next,
      r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: e.clientX, y: e.clientY },
    )
  }

  const current = OPTIONS.find((o) => o.choice === choice) ?? OPTIONS[0]!
  return (
    <div ref={ref} className="relative">
      <button
        ref={button}
        type="button"
        data-testid="theme-toggle"
        aria-label={`Theme: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Theme: ${current.label}`}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-fg/[0.06] hover:text-fg"
        onClick={() => setOpen((o) => !o)}
      >
        {choice === 'system' ? (
          <Monitor size={16} />
        ) : theme === 'light' ? (
          <Sun size={16} />
        ) : (
          <Moon size={16} />
        )}
      </button>
      {open && (
        <div
          role="menu"
          data-no-drag
          className="absolute right-0 top-10 z-50 w-60 animate-fade-up rounded-xl border border-line/80 bg-panel/95 p-1.5 shadow-2xl shadow-shade/50 backdrop-blur-xl"
        >
          <p className="px-2 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
            Appearance
          </p>
          {OPTIONS.map((o) => (
            <button
              key={o.choice}
              type="button"
              role="menuitemradio"
              aria-checked={choice === o.choice}
              data-testid={`theme-${o.choice}`}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-fg/[0.05] ${
                choice === o.choice ? 'text-fg' : 'text-muted'
              }`}
              onClick={(e) => pick(o.choice, e)}
            >
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                  choice === o.choice ? 'bg-accent/15 text-accent-fg' : 'bg-fg/[0.05]'
                }`}
              >
                {o.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{o.label}</span>
                <span className="block text-[11px] text-faint">{o.hint}</span>
              </span>
              {choice === o.choice && <Check size={14} className="text-accent-fg" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
