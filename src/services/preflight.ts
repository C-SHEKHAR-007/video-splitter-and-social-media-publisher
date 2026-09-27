import type { Project } from '@/models/project'
import { ensureFonts } from '@/render/fonts'
import { layoutTextLayer } from '@/render/overlayRenderer'
import { computeParts, includedCount } from './parts'
import { tokensFor, type PlannedJob } from './exportService'
import { estimateBytes, formatBytes, safeAreaIntrusions } from './preflightChecks'

export { estimateBytes, formatBytes, safeAreaIntrusions }

export interface Check {
  id: string
  level: 'error' | 'warning'
  message: string
}

/**
 * Pre-flight before an export (PLAN §7.4 step 1). Errors block the export; warnings don't.
 * Text is laid out for every part's own tokens, so "Part 10/10" is checked too (fix P3).
 */
export async function runPreflight(
  project: Project,
  jobs: PlannedJob[],
  folder: {
    dir: string | null
    info: { exists: boolean; writable: boolean; freeBytes: number | null } | null
  },
): Promise<Check[]> {
  const checks: Check[] = []
  const source = project.source
  if (!source) return [{ id: 'source', level: 'error', message: 'Import a video first.' }]
  if (!jobs.length)
    checks.push({ id: 'none', level: 'error', message: 'Select at least one part to export.' })

  if (!folder.dir) checks.push({ id: 'folder', level: 'error', message: 'Choose an export folder.' })
  else if (folder.info && !folder.info.exists)
    checks.push({
      id: 'folder',
      level: 'error',
      message: `The export folder no longer exists: ${folder.dir}`,
    })
  else if (folder.info && !folder.info.writable)
    checks.push({ id: 'folder', level: 'error', message: `The export folder is not writable: ${folder.dir}` })

  const seconds = jobs.reduce((t, j) => t + j.part.duration, 0)
  const copy = project.export.mode === 'copy'
  const needed = copy
    ? Math.round((source.sizeBytes * seconds) / source.duration)
    : estimateBytes(project.export, seconds, project.canvas)
  const free = folder.info?.freeBytes
  if (free != null && needed > free) {
    checks.push({
      id: 'space',
      level: 'error',
      message: `Not enough disk space: about ${formatBytes(needed)} needed, ${formatBytes(free)} free.`,
    })
  }

  if (copy) return checks // fast split: the picture is untouched, nothing else to check

  // Overflow: lay out each text layer with each part's tokens.
  const parts = computeParts(project.splits, source.frameCount, source.fps, project.partMeta)
  const total = includedCount(parts)
  const contexts = jobs.map((j) => ({ part: j.part, tokens: tokensFor(project, j.part, total) }))
  await ensureFonts(
    project,
    contexts.map((c) => c.tokens),
  )
  const ctx = new OffscreenCanvas(8, 8).getContext('2d')!
  for (const layer of project.layers) {
    if (layer.type !== 'text' || !layer.visible) continue
    const overflowing = contexts
      .filter((c) => layoutTextLayer(ctx, layer, c.tokens).overflow)
      .map((c) => c.part.name)
    if (overflowing.length) {
      checks.push({
        id: `overflow-${layer.id}`,
        level: 'warning',
        message: `“${layer.name}” text doesn't fit its box in ${overflowing.length === jobs.length ? 'every part' : overflowing.join(', ')}.`,
      })
    }
  }

  const intruding = safeAreaIntrusions(project)
  if (intruding.length) {
    checks.push({
      id: 'safe',
      level: 'warning',
      message: `Outside the safe area (may be hidden by the Reels UI): ${intruding.join(', ')}.`,
    })
  }

  const max = project.export.maxPartSeconds
  if (max !== null) {
    const long = jobs.filter((j) => j.part.duration > max + 1e-6).map((j) => j.part.name)
    if (long.length)
      checks.push({ id: 'max', level: 'warning', message: `Longer than ${max} s: ${long.join(', ')}.` })
  }
  if (source.isVfr)
    checks.push({
      id: 'vfr',
      level: 'warning',
      message: 'Variable frame rate source: exported as constant frame rate.',
    })
  return checks
}
