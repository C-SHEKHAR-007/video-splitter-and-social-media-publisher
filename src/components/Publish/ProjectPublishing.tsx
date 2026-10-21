import type { ProjectPublishing } from '@shared/publishing'
import { useProjectPublishing } from '@/services/projectPublishing'
import { stateLabel } from './format'
import { PlatformMark } from './ui'

/** "8 parts · 5 live on Facebook · 3 scheduled · 2 on Instagram" */
export function ProjectPublishingLine({ projectDir }: { projectDir: string }) {
  const p = useProjectPublishing(projectDir)
  if (!p) return null
  const bits = [
    `${p.parts} part${p.parts === 1 ? '' : 's'} in publishing`,
    p.facebook.published ? `${p.facebook.published} live on Facebook` : null,
    p.facebook.scheduled + p.instagram.scheduled
      ? `${p.facebook.scheduled + p.instagram.scheduled} scheduled`
      : null,
    p.instagram.published ? `${p.instagram.published} on Instagram` : null,
  ].filter(Boolean)
  return (
    <span className="block truncate text-[11px] text-brand-teal/80" data-testid="project-publishing">
      {bits.join(' · ')}
    </span>
  )
}

/** On a part card: where this part (of the latest export) is on Facebook and Instagram. */
export function PartPublishingBadge({
  info,
  exportNumber,
}: {
  info: ProjectPublishing | null
  exportNumber: number | null
}) {
  if (!info || exportNumber === null) return null
  const latestRun = info.byPart.reduce((m, b) => (b.run > m ? b.run : m), '')
  const entry = info.byPart.find((b) => b.run === latestRun && b.part === exportNumber)
  if (!entry) return null
  const live = entry.facebook === 'PUBLISHED' || entry.instagram === 'PUBLISHED'
  return (
    <span
      data-testid="part-publishing"
      title={`Facebook: ${stateLabel(entry.facebook)}${entry.instagram ? ` · Instagram: ${stateLabel(entry.instagram)}` : ''}`}
      className={`flex items-center gap-0.5 rounded px-1 text-[10px] ${live ? 'bg-brand-teal/15 text-brand-teal' : 'bg-app text-muted'}`}
    >
      <PlatformMark platform="facebook" size={9} />
      {entry.instagram && <PlatformMark platform="instagram" size={9} />}
      {live ? 'live' : stateLabel(entry.facebook).toLowerCase()}
    </span>
  )
}
