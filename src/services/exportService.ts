import type { ExportBatch, ExportJobSpec } from '@shared/export'
import { computeLayout } from '@/layout/computeLayout'
import type { ExportSettings } from '@/models/export'
import type { Project } from '@/models/project'
import type { Part } from '@/models/timeline'
import { frameKey, rasterizeFrame } from '@/render/rasterize'
import type { TokenContext } from '@/render/tokens'
import { platform } from '@/platform'
import { createId } from '@/utils/ids'
import { formatFilename, uniqueFilenames } from './filename'
import { computeParts, includedCount } from './parts'

export function outputSize(settings: ExportSettings): { width: number; height: number } {
  return settings.resolution === '720x1280' ? { width: 720, height: 1280 } : { width: 1080, height: 1920 }
}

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
  const chosen = parts.filter((p) => !p.excluded && (!only || only.includes(p.index)))
  const names = uniqueFilenames(
    chosen.map((p) =>
      formatFilename(project.export.filenamePattern, {
        name: project.name,
        n: p.exportNumber!,
        total,
        part: p.name,
      }),
    ),
  )
  return chosen.map((part, i) => ({ part, fileName: names[i]! }))
}

export interface BuiltBatch {
  batch: ExportBatch
  overflow: { part: Part; layerIds: string[] }[]
}

/** Rasterizes every needed frame PNG and assembles the batch for main (PLAN §7.4 step 2). */
export async function buildBatch(
  project: Project,
  jobs: PlannedJob[],
  opts: { outputDir: string; overwrite: boolean; onProgress?: (done: number, total: number) => void },
): Promise<BuiltBatch> {
  const source = project.source
  if (!source) throw new Error('Import a video first')
  const snapshot = structuredClone(project)
  const settings = snapshot.export
  const { width, height } = outputSize(settings)
  const layout = computeLayout(snapshot, width, height)!
  const total = includedCount(computeParts(snapshot.splits, source.frameCount, source.fps, snapshot.partMeta))

  const pngs: Uint8Array[] = []
  const pngIndexByKey = new Map<string, number>()
  const specs: ExportJobSpec[] = []
  const overflow: BuiltBatch['overflow'] = []

  for (const [i, { part, fileName }] of jobs.entries()) {
    const tokens = tokensFor(snapshot, part, total)
    const key = frameKey(snapshot, tokens)
    let pngIndex = pngIndexByKey.get(key)
    if (pngIndex === undefined) {
      const frame = await rasterizeFrame(snapshot, tokens, width, height)
      pngIndex = pngs.push(frame.png) - 1
      pngIndexByKey.set(key, pngIndex)
      if (frame.overflow.length) overflow.push({ part, layerIds: frame.overflow })
    }
    specs.push({
      id: createId(),
      partIndex: part.index,
      label: part.name,
      startFrame: part.startFrame,
      endFrame: part.endFrame,
      fileName,
      pngIndex,
    })
    opts.onProgress?.(i + 1, jobs.length)
  }

  const fps = settings.fps === 'source' ? null : { num: settings.fps, den: 1 }
  return {
    overflow,
    batch: {
      sourcePath: source.path,
      outputDir: opts.outputDir,
      output: { width, height, fps },
      videoRect: layout.video,
      quality: settings.quality,
      encoder: settings.encoder,
      includeAudio: settings.includeAudio,
      audioFades: settings.audioFades,
      overwrite: opts.overwrite,
      jobs: specs,
      pngs,
      snapshot,
    },
  }
}

export async function submit(batch: ExportBatch): Promise<string> {
  return (await platform.submitExport(batch)).batchId
}
