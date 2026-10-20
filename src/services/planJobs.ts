import type { Project } from '@/models/project'
import type { Part } from '@/models/timeline'
import type { TokenContext } from '@/render/tokens'
import { formatFilename, uniqueFilenames } from './filename'
import { computeParts, includedCount } from './parts'

export function tokensFor(project: Project, part: Part, total: number): TokenContext {
  return { part: part.exportNumber ?? 0, total, name: project.name, start: part.start, end: part.end }
}

export interface PlannedJob {
  part: Part
  fileName: string
}

/** Included parts (optionally a subset by index), with their final unique file names. */
export function planJobs(project: Project, only?: number[]): PlannedJob[] {
  const source = project.source
  if (!source) return []
  const parts = computeParts(project.splits, source.frameCount, source.fps, project.partMeta)
  const total = includedCount(parts)
  // Names are decided over ALL included parts, so exporting or retrying a subset gives each part the same
  // name it has in a full export (and never another part's name).
  const included = parts.filter((p) => !p.excluded)
  const names = uniqueFilenames(
    included.map((p) =>
      formatFilename(project.export.filenamePattern, {
        name: project.name,
        n: p.exportNumber!,
        total,
        part: p.name,
      }),
    ),
  )
  return included
    .map((part, i) => ({ part, fileName: names[i]! }))
    .filter(({ part }) => !only || only.includes(part.index))
}
