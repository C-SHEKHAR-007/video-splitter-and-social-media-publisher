import type { Project } from '@/models/project'
import { ensureFonts } from '@/render/fonts'
import { layoutTextLayer } from '@/render/overlayRenderer'
import { computeParts, includedCount } from './parts'
import { tokensFor, type PlannedJob } from './exportService'
import {
  estimateBytes,
  formatBytes,
  layersOffCanvas,
  safeAreaIntrusions,
  videoOffCanvas,
} from './preflightChecks'

export { estimateBytes, formatBytes, safeAreaIntrusions, videoOffCanvas }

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

  // No folder yet: the project's workspace folder is created on export.
  if (!folder.dir) {
    /* nothing to check */
  } else if (folder.info && !folder.info.exists)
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
    : estimateBytes(project.export, seconds, project.canvas, source.fps.num / source.fps.den)
  const free = folder.info?.freeBytes
  if (free != null && needed > free) {
    checks.push({
      id: 'space',
      level: 'error',
      message: `Not enough disk space: about ${formatBytes(needed)} needed, ${formatBytes(free)} free.`,
    })
  }

  if (copy) return checks // fast split: the picture is untouched, nothing else to check

  if (videoOffCanvas(project))
    checks.push({
      id: 'offcanvas',
      level: 'error',
      message: 'The video is entirely outside the canvas. Drag it back or use Fit.',
    })

  const off = layersOffCanvas(project)
  if (off.length)
    checks.push({
      id: 'layers-offcanvas',
      level: 'warning',
      message: `Outside the canvas, so not in the export: ${off.join(', ')}.`,
    })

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
    const results = contexts.map((c) => ({ c, r: layoutTextLayer(ctx, layer, c.tokens) }))
    const overflowing = results.filter(({ r }) => r.overflow).map(({ c }) => c.part.name)
    const shrunk = results.filter(({ r }) => !r.overflow && r.fitRatio < 0.6).map(({ c }) => c.part.name)
    if (shrunk.length) {
      checks.push({
        id: `shrunk-${layer.id}`,
        level: 'warning',
        message: `“${layer.name}” text is shrunk below 60% to fit in ${shrunk.length === jobs.length ? 'every part' : shrunk.join(', ')}.`,
      })
    }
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
