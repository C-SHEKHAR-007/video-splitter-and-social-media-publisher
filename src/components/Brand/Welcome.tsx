import { useState } from 'react'
import { Film, FolderOpen } from 'lucide-react'
import { importVideo } from '@/services/importVideo'
import { openProject } from '@/services/project/projectActions'
import { ProjectList } from '../Workspace/ProjectList'
import { BrandLogo } from './Logo'

/** Shown in place of the canvas until a video is imported. */
export function Welcome() {
  const [error, setError] = useState<string | null>(null)
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-6 overflow-y-auto p-6"
      data-testid="welcome"
    >
      <BrandLogo size={200} />
      <p className="max-w-sm text-center text-muted">
        Choose a video to split into parts. Set the frame size, place the video, add text or images if you
        like, mark the split points, then export. The video is copied into its own project folder; your
        original is never changed.
      </p>
      <div className="flex gap-2">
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
      </div>
      {error && <p className="text-warn">{error}</p>}
      <ProjectList />
    </div>
  )
}
