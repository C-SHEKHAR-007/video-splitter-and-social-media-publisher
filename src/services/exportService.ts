import type { Encoder, ExportBatch, ExportJobSpec } from '@shared/export'
import { computeLayout, outputSize } from '@/layout/computeLayout'
import type { Project } from '@/models/project'
import type { Part } from '@/models/timeline'
import { frameKey, rasterizeFrame } from '@/render/rasterize'
import { platform } from '@/platform'
import { createId } from '@/utils/ids'
import { computeParts, includedCount } from './parts'
import { planJobs, tokensFor, type PlannedJob } from './planJobs'

export { outputSize, planJobs, tokensFor, type PlannedJob }

export interface BuiltBatch {
  batch: ExportBatch
  overflow: { part: Part; layerIds: string[] }[]
}

/**
 * The encoder an export really uses: the saved one, or the CPU's where that isn't available (another PC, a
 * graphics driver update).
 */
export function usableEncoder(saved: Encoder, available: readonly Encoder[]): Encoder {
  return available.includes(saved) ? saved : 'libx264'
}

/** Rasterizes every needed frame PNG and assembles the batch for main (PLAN §7.4 step 2). */
export async function buildBatch(
  project: Project,
  jobs: PlannedJob[],
  opts: { projectDir: string; onProgress?: (done: number, total: number) => void },
): Promise<BuiltBatch> {
  const source = project.source
  if (!source) throw new Error('Import a video first')
  const snapshot = structuredClone(project)
  const settings = snapshot.export
  const { width, height } = outputSize(snapshot)
  const layout = computeLayout(snapshot, width, height)!
  const total = includedCount(computeParts(snapshot.splits, source.frameCount, source.fps, snapshot.partMeta))

  const pngs: Uint8Array[] = []
  const pngIndexByKey = new Map<string, number>()
  const specs: ExportJobSpec[] = []
  const overflow: BuiltBatch['overflow'] = []

  for (const [i, { part, fileName }] of jobs.entries()) {
    const tokens = tokensFor(snapshot, part, total)
    const key = frameKey(snapshot, tokens)
    let pngIndex = settings.mode === 'copy' ? 0 : pngIndexByKey.get(key)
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
      ...(part.exportNumber ? { partNumber: part.exportNumber, partTotal: total } : {}),
    })
    opts.onProgress?.(i + 1, jobs.length)
  }

  const encoder = usableEncoder(settings.encoder, await platform.encoders())
  const fps = settings.fps === 'source' ? null : { num: settings.fps, den: 1 }
  return {
    overflow,
    batch: {
      sourcePath: source.path,
      projectDir: opts.projectDir,
      projectName: project.name,
      output: { width, height, fps },
      videoRect: layout.video,
      quality: settings.quality,
      encoder,
      mode: settings.mode,
      includeAudio: settings.includeAudio,
      audioFades: settings.audioFades,
      jobs: specs,
      pngs,
      snapshot,
    },
  }
}

export async function submit(batch: ExportBatch): Promise<string> {
  return (await platform.submitExport(batch)).batchId
}
