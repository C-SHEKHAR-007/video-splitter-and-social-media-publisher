import { useMemo, useState } from 'react'
import { Eye, EyeOff, TriangleAlert } from 'lucide-react'
import type { Part } from '@/models/timeline'
import { useThumbnail } from '@/hooks/useThumbnail'
import { computeParts, includedCount, partIndexAt } from '@/services/parts'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { formatClock, formatDuration } from '@/utils/time'
import { useDocumentStore } from '@/store/documentStore'
import type { ProjectPublishing } from '@shared/publishing'
import { useProjectPublishing } from '@/services/projectPublishing'
import { PartPublishingBadge } from '../Publish/ProjectPublishing'

export function PartList() {
  const source = useEditorStore((s) => s.project.source)
  const splits = useEditorStore((s) => s.project.splits)
  const partMeta = useEditorStore((s) => s.project.partMeta)
  const maxPart = useEditorStore((s) => s.project.export.maxPartSeconds)
  const currentIndex = usePlaybackStore((s) => partIndexAt(splits, s.currentFrame))
  const publishing = useProjectPublishing(useDocumentStore((s) => s.projectDir))
  const parts = useMemo(
    () => (source ? computeParts(splits, source.frameCount, source.fps, partMeta) : []),
    [source, splits, partMeta],
  )

  if (!source || parts.length < 2) {
    return (
      <div className="flex h-11 items-center gap-2 border-b border-line px-3" data-testid="part-list">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Parts</span>
        <span className="text-faint">
          {source
            ? 'Press S or use Split / Auto-split to cut the video into parts.'
            : 'Import a video to start.'}
        </span>
      </div>
    )
  }

  const total = includedCount(parts)
  return (
    <div
      className="flex h-[84px] items-center gap-2 overflow-x-auto border-b border-line px-3"
      data-testid="part-list"
    >
      {parts.map((p) => (
        <PartCard
          key={p.startFrame}
          part={p}
          total={total}
          path={source.path}
          current={p.index === currentIndex}
          over={maxPart !== null && p.duration > maxPart + 1e-6}
          publishing={publishing}
        />
      ))}
    </div>
  )
}

function PartCard({
  part,
  total,
  path,
  current,
  over,
  publishing,
}: {
  part: Part
  total: number
  path: string
  current: boolean
  over: boolean
  publishing: ProjectPublishing | null
}) {
  const setPartMeta = useEditorStore((s) => s.setPartMeta)
  const thumb = useThumbnail(path, (part.start + part.end) / 2)
  const [renaming, setRenaming] = useState(false)

  return (
    <div
      data-testid="part-card"
      data-current={current}
      data-excluded={part.excluded}
      onClick={() => {
        player.pause()
        player.seekFrame(part.startFrame)
      }}
      className={`flex h-[68px] w-56 shrink-0 cursor-pointer gap-2 rounded-md border p-1.5 ${
        current ? 'border-accent bg-accent-soft' : 'border-line bg-raised hover:border-faint'
      } ${part.excluded ? 'opacity-50' : ''}`}
    >
      <div className="h-full w-[72px] shrink-0 overflow-hidden rounded bg-app">
        {thumb && <img src={thumb} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div className="flex items-center gap-1">
          {renaming ? (
            <input
              autoFocus
              defaultValue={part.name}
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                // Unchanged (or the default "Part N"): don't freeze the default name as a custom one.
                const name = e.target.value.trim()
                const isDefault = name === '' || name === `Part ${part.index + 1}`
                if (name !== part.name) setPartMeta(part.startFrame, { name: isDefault ? '' : name })
                setRenaming(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setRenaming(false)
              }}
              className="h-5 min-w-0 flex-1 rounded border border-faint bg-app px-1 text-[12px] focus:outline-none"
            />
          ) : (
            <span
              className="min-w-0 flex-1 truncate font-medium"
              onDoubleClick={() => setRenaming(true)}
              title="Double-click to rename"
            >
              {part.name}
            </span>
          )}
          <button
            type="button"
            data-testid="part-exclude"
            aria-label={part.excluded ? 'Include in export' : 'Exclude from export'}
            title={part.excluded ? 'Include in export' : 'Exclude from export'}
            className="text-muted hover:text-fg"
            onClick={(e) => {
              e.stopPropagation()
              setPartMeta(part.startFrame, { excluded: !part.excluded })
            }}
          >
            {part.excluded ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
        <span className="font-mono text-[11px] text-muted">
          {formatClock(part.start)}–{formatClock(part.end)}
        </span>
        <div className="flex items-center justify-between text-[11px]">
          <span
            className={over ? 'flex items-center gap-1 text-warn' : 'text-faint'}
            data-testid="part-duration"
          >
            {over && <TriangleAlert size={11} />}
            {formatDuration(part.duration)}
          </span>
          <PartPublishingBadge info={publishing} exportNumber={part.exportNumber} />
          <span className="rounded bg-app px-1 font-mono text-faint" data-testid="part-export-number">
            {part.exportNumber === null ? 'skip' : `${part.exportNumber}/${total}`}
          </span>
        </div>
      </div>
    </div>
  )
}
