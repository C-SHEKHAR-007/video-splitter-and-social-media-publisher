import { useEffect } from 'react'
import { X } from 'lucide-react'
import { useUiStore } from '@/store/uiStore'

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'Playback',
    items: [
      ['Space', 'Play / pause'],
      ['← / →', 'One frame back / forward'],
      ['Shift + ← / →', 'One second back / forward'],
      ['Home / End', 'Start / end'],
    ],
  },
  {
    title: 'Splitting',
    items: [
      ['S', 'Split at the playhead'],
      ['[ / ]', 'Previous / next split'],
      ['Delete', 'Remove the selected split'],
      ['Ctrl + wheel', 'Zoom the timeline'],
    ],
  },
  {
    title: 'Editing',
    items: [
      ['Arrows (Shift: 10 px)', 'Nudge the selected video or layer'],
      ['Delete', 'Delete the selected layer'],
      ['Ctrl + D', 'Duplicate the layer'],
      ['Esc', 'Deselect'],
      ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'],
    ],
  },
  {
    title: 'Files',
    items: [
      ['Ctrl + O / Ctrl + S', 'Open / save project'],
      ['Ctrl + Shift + S', 'Save a copy elsewhere'],
      ['Ctrl + N', 'New project'],
      ['Ctrl + E', 'Export'],
      ['Ctrl + 1 / 2 / 3', 'Home / Studio / Publish'],
      ['?', 'This list'],
    ],
  },
]

export function ShortcutsOverlay() {
  const open = useUiStore((s) => s.shortcutsOpen)
  const setOpen = useUiStore((s) => s.setShortcutsOpen)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-scrim/60 backdrop-blur-sm"
      onClick={() => setOpen(false)}
      data-testid="shortcuts"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div
        className="w-[720px] animate-dialog-in rounded-xl border border-line/80 bg-panel p-5 shadow-2xl shadow-shade/60"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center">
          <h2 className="text-[15px] font-semibold">Keyboard shortcuts</h2>
          <button
            type="button"
            aria-label="Close"
            className="ml-auto text-muted hover:text-fg"
            onClick={() => setOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-5">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {g.title}
              </h3>
              <dl className="space-y-1.5">
                {g.items.map(([keys, what]) => (
                  <div key={keys + what} className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted">{what}</dt>
                    <dd className="shrink-0 rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px]">
                      {keys}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="mt-4 text-[11px] text-faint">
          Tip: drop a video, project or image anywhere on the window to open it.
        </p>
      </div>
    </div>
  )
}
