import { useState } from 'react'
import { Film, FolderOpen, PenLine } from 'lucide-react'
import { importVideo } from '@/services/importVideo'
import { openProject } from '@/services/project/projectActions'
import { useUiStore } from '@/store/uiStore'
import { ProjectList } from '../Workspace/ProjectList'
import { BrandLogo } from './Logo'

/** Studio's home, filling the window until a video is chosen or a project opened. */
export function Welcome() {
  const [error, setError] = useState<string | null>(null)
  return (
    <div
      className="min-h-0 overflow-y-auto bg-[radial-gradient(900px_420px_at_50%_-10%,rgba(39,110,253,0.10),transparent)]"
      data-testid="welcome"
    >
      <div className="mx-auto flex min-h-full w-full max-w-[880px] flex-col justify-center gap-8 px-6 py-8">
        <section className="flex items-center gap-8">
          <BrandLogo size={164} />
          <div className="min-w-0 flex-1">
            <h1 className="mb-2 text-[22px] font-semibold tracking-tight">Split a video into parts</h1>
            <p className="mb-5 max-w-[520px] text-muted">
              Set the frame size, place the video, add text or images if you like, mark the split points, then
              export. The video is copied into its own project folder, and your original is never changed.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="welcome-import"
                className="bg-brand-gradient flex h-10 items-center gap-2 rounded-lg px-5 font-medium text-white shadow-[0_2px_16px_rgba(39,110,253,0.4)] hover:brightness-110"
                onClick={async () => setError(await importVideo())}
              >
                <Film size={16} /> Choose a video…
              </button>
              <button
                type="button"
                className="flex h-10 items-center gap-2 rounded-lg border border-line bg-raised px-4 text-muted hover:text-fg"
                onClick={() => void openProject()}
              >
                <FolderOpen size={16} /> Open project file…
              </button>
              <button
                type="button"
                data-testid="welcome-blank"
                className="flex h-10 items-center gap-2 rounded-lg px-3 text-muted hover:text-fg"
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
