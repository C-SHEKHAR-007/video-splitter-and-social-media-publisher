import { useState } from 'react'
import { Film, FolderOpen, PenLine, Scissors, Send, Type } from 'lucide-react'
import { importVideo } from '@/services/importVideo'
import { openProject } from '@/services/project/projectActions'
import { useUiStore } from '@/store/uiStore'
import { ProjectList } from '../Workspace/ProjectList'
import { BrandLogo } from './Logo'

const FEATURES = [
  { icon: Scissors, title: 'Frame-exact splits', text: 'By hand or every N seconds' },
  { icon: Type, title: 'Text, emoji, images', text: 'Anywhere on any canvas' },
  { icon: Send, title: 'Straight to posting', text: 'Facebook and Instagram' },
]

/** Studio's home, filling the window until a video is chosen or a project opened. */
export function Welcome() {
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="min-h-0 overflow-y-auto" data-testid="welcome">
      <div className="mx-auto flex min-h-full w-full max-w-[920px] flex-col justify-center gap-8 px-6 py-8">
        <section className="glass glow-border flex animate-fade-up items-center gap-8 rounded-2xl p-7">
          <div className="relative shrink-0">
            <div className="absolute inset-4 rounded-full bg-accent/30 blur-3xl" aria-hidden="true" />
            <div className="relative">
              <BrandLogo size={156} />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
              Split · design · publish
            </p>
            <h1 className="mb-2 text-[28px] font-bold leading-tight tracking-tight">
              Split a video into parts
            </h1>
            <p className="mb-4 max-w-[540px] text-muted">
              Set the frame size, place the video, add text or images if you like, mark the split points, then
              export. The video is copied into its own project folder, and your original is never changed.
            </p>
            <ul className="mb-5 grid gap-2 sm:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-2.5">
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/80 bg-app/60 text-accent">
                    <Icon size={14} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12.5px] font-medium">{title}</span>
                    <span className="block text-[11.5px] text-muted">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="welcome-import"
                className="bg-brand-gradient flex h-10 items-center gap-2 rounded-lg px-5 font-medium text-white shadow-[0_6px_24px_-6px_rgba(139,92,246,0.75)] transition-all hover:brightness-110 active:scale-[0.98]"
                onClick={async () => setError(await importVideo())}
              >
                <Film size={16} /> Choose a video…
              </button>
              <button
                type="button"
                className="flex h-10 items-center gap-2 rounded-lg border border-line bg-raised/70 px-4 text-muted transition-colors hover:border-faint/70 hover:text-fg"
                onClick={() => void openProject()}
              >
                <FolderOpen size={16} /> Open project file…
              </button>
              <button
                type="button"
                data-testid="welcome-blank"
                className="flex h-10 items-center gap-2 rounded-lg px-3 text-muted transition-colors hover:bg-white/[0.05] hover:text-fg"
                title="Design text and images first; add the video later"
                onClick={() => useUiStore.getState().setBlankCanvas(true)}
              >
                <PenLine size={15} /> Empty canvas
              </button>
            </div>
            <p className="mt-3 text-[12px] text-faint">Or drop a video file anywhere in this window.</p>
            {error && <p className="mt-2 text-warn">{error}</p>}
          </div>
        </section>
        <ProjectList />
      </div>
    </div>
  )
}
