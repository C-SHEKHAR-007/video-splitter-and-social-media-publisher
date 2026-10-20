import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExportBatch, JobState, QueueState } from '@shared/export'
import type { MediaInfo } from '@shared/media'
import { appDir } from './appDirs'
import { analyseKeyframes, buildCopyArgs } from './fastSplit'
import { buildFfmpegArgs, jobDuration, type RenderJobInput } from './ffmpegArgs'
import { probe } from './probe'
import { runFfmpeg } from './runner'

type Listener = (state: QueueState, done: boolean) => void

/**
 * Runs export jobs one at a time in the main process (PLAN §7.4). It owns an immutable copy of the batch,
 * so edits in the window and window reloads don't affect a running export.
 */
export class ExportQueue {
  private state: QueueState = { batchId: null, outputDir: null, running: false, jobs: [] }
  private controllers = new Map<string, AbortController>()
  private listeners = new Set<Listener>()

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState(): QueueState {
    return structuredClone(this.state)
  }

  private emit(done = false): void {
    const snapshot = this.getState()
    for (const l of this.listeners) l(snapshot, done)
  }

  private patchJob(id: string, patch: Partial<JobState>): void {
    this.state.jobs = this.state.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j))
  }

  /** Returns the output paths of the batch that already exist. */
  static existing(batch: Pick<ExportBatch, 'outputDir' | 'jobs'>): string[] {
    return batch.jobs.map((j) => join(batch.outputDir, j.fileName)).filter((p) => existsSync(p))
  }

  private submitting = false

  /** Accepts one batch at a time. The guard is set before any await, so a double submit is refused. */
  async submit(batch: ExportBatch): Promise<string> {
    if (this.state.running || this.submitting) throw new Error('An export is already running')
    this.submitting = true
    try {
      return await this.setup(batch)
    } finally {
      this.submitting = false
    }
  }

  private async setup(batch: ExportBatch): Promise<string> {
    const dirInfo = await stat(batch.outputDir).catch(() => null)
    if (!dirInfo?.isDirectory()) throw new Error(`Output folder not found: ${batch.outputDir}`)
    if (!batch.overwrite) {
      const clash = ExportQueue.existing(batch)
      if (clash.length) throw new Error(`Files already exist: ${clash.join(', ')}`)
    }

    const info = await probe(batch.sourcePath)
    const batchId = randomUUID()
    const tmp = join(await appDir('tmp'), batchId)
    await mkdir(tmp, { recursive: true })
    try {
      return await this.start(batch, info, batchId, tmp)
    } catch (err) {
      await rm(tmp, { recursive: true, force: true }) // e.g. "not on a keyframe": don't leave PNGs behind
      throw err
    }
  }

  private async start(batch: ExportBatch, info: MediaInfo, batchId: string, tmp: string): Promise<string> {
    const pngPaths = await Promise.all(
      batch.pngs.map(async (png, i) => {
        const p = join(tmp, `frame_${String(i).padStart(3, '0')}.png`)
        await writeFile(p, png)
        return p
      }),
    )

    type Run = { args: string[]; outputPath: string; durationSec: number }
    let runs: [string, Run][]
    if (batch.mode === 'copy') {
      // Fast split: every cut must be on a keyframe of a file verified to copy without losing frames.
      const kf = await analyseKeyframes(batch.sourcePath, info)
      if (!kf.copyable) throw new Error(kf.reason ?? 'This video cannot be split without re-encoding')
      const allowed = new Set([...kf.keyframes, info.frameCount])
      const off = batch.jobs.filter(
        (j) => !allowed.has(j.startFrame) || !allowed.has(Math.min(j.endFrame, info.frameCount)),
      )
      if (off.length)
        throw new Error(
          `Not on a keyframe: ${off.map((j) => j.label).join(', ')}. Snap the cuts to keyframes first.`,
        )
      runs = batch.jobs.map((job) => {
        const outputPath = join(batch.outputDir, job.fileName)
        const endFrame = Math.min(job.endFrame, info.frameCount)
        const args = buildCopyArgs({
          sourcePath: batch.sourcePath,
          fps: info.fps,
          startFrame: job.startFrame,
          endFrame,
          includeAudio: batch.includeAudio,
          outputPath,
        })
        return [
          job.id,
          { args, outputPath, durationSec: ((endFrame - job.startFrame) * info.fps.den) / info.fps.num },
        ]
      })
    } else {
      runs = batch.jobs.map((job) => {
        const input: RenderJobInput = {
          source: {
            path: batch.sourcePath,
            fps: info.fps,
            height: info.height,
            colorSpace: info.colorSpace,
            hasAudio: info.hasAudio,
            hdr: info.hdr,
          },
          startFrame: job.startFrame,
          endFrame: Math.min(job.endFrame, info.frameCount),
          output: batch.output,
          videoRect: batch.videoRect,
          framePngPath: pngPaths[job.pngIndex]!,
          outputPath: join(batch.outputDir, job.fileName),
          quality: batch.quality,
          includeAudio: batch.includeAudio,
          audioFades: batch.audioFades,
          encoder: batch.encoder,
        }
        return [
          job.id,
          { args: buildFfmpegArgs(input), outputPath: input.outputPath, durationSec: jobDuration(input) },
        ]
      })
    }

    this.state = {
      batchId,
      outputDir: batch.outputDir,
      running: true,
      jobs: batch.jobs.map((j, i) => ({
        id: j.id,
        partIndex: j.partIndex,
        label: j.label,
        outputPath: runs[i]![1].outputPath,
        status: 'waiting',
        progress: 0,
        etaSeconds: null,
        durationSec: runs[i]![1].durationSec,
      })),
    }
    this.emit()
    void this.run(batchId, runs, tmp)
    return batchId
  }

  private async run(
    batchId: string,
    runs: [string, { args: string[]; outputPath: string }][],
    tmp: string,
  ): Promise<void> {
    for (const [id, input] of runs) {
      if (this.state.batchId !== batchId) return
      const job = this.state.jobs.find((j) => j.id === id)
      if (!job || job.status !== 'waiting') continue

      const controller = new AbortController()
      this.controllers.set(id, controller)
      this.patchJob(id, { status: 'rendering', progress: 0 })
      this.emit()

      let lastEmit = 0
      const result = await runFfmpeg(input.args, {
        durationSec: job.durationSec,
        outputPath: input.outputPath,
        signal: controller.signal,
        onProgress: (p) => {
          const eta = p.speed && p.speed > 0 ? ((1 - p.fraction) * job.durationSec) / p.speed : null
          this.patchJob(id, { progress: p.fraction, etaSeconds: eta })
          const now = Date.now()
          if (now - lastEmit > 150) {
            lastEmit = now
            this.emit()
          }
        },
      })
      this.controllers.delete(id)

      if (result.ok) this.patchJob(id, { status: 'done', progress: 1, etaSeconds: 0 })
      else if (result.cancelled) this.patchJob(id, { status: 'cancelled', etaSeconds: null })
      else
        this.patchJob(id, {
          status: 'error',
          etaSeconds: null,
          error: result.stderrTail || `ffmpeg exited with ${result.exitCode}`,
        })
      this.emit()
    }
    this.state.running = false
    await rm(tmp, { recursive: true, force: true })
    this.emit(true)
  }

  /** Cancels one job, or the whole batch when jobId is omitted. */
  cancel(batchId: string, jobId?: string): void {
    if (this.state.batchId !== batchId) return
    for (const job of this.state.jobs) {
      if (jobId && job.id !== jobId) continue
      if (job.status === 'waiting') this.patchJob(job.id, { status: 'cancelled' })
      if (job.status === 'rendering') this.controllers.get(job.id)?.abort()
    }
    this.emit()
  }
}

/** Removes temp folders left behind by a crash (PLAN §7.4 step 5). */
export async function cleanStaleTemp(): Promise<void> {
  await rm(await appDir('tmp'), { recursive: true, force: true })
  await appDir('tmp')
  // Preview copies interrupted by a crash or quit leave a partial file that nothing would reuse.
  const proxies = await appDir('proxies')
  for (const name of await readdir(proxies))
    if (name.includes('.part')) await rm(join(proxies, name), { force: true })
}
