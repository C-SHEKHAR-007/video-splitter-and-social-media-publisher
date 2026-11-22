import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MAX_ATTEMPTS, type ExportBatch, type JobState, type QueueState } from '@shared/export'
import type { MediaInfo } from '@shared/media'
import type { RunJob, RunManifest } from '@shared/workspace'
import { appDir } from './appDirs'
import { availableEncoders } from './capabilities'
import { writeAtomic } from './cacheFiles'
import { analyseKeyframes, buildCopyArgs } from './fastSplit'
import type { KeyframeInfo } from '@shared/export'
import { buildFfmpegArgs, jobDuration, type RenderJobInput } from './ffmpegArgs'
import { probe } from './probe'
import { runFfmpeg } from './runner'
import { appendHistory, createRunDir, readManifest, runStatus, summarize, writeManifest } from './workspace'

type Listener = (state: QueueState, done: boolean) => void
/** A part finished: its run folder, the run's manifest and the part (for publishing). */
export type PartDoneListener = (runDir: string, manifest: RunManifest, job: RunJob) => void
type Run = { job: RunJob; args: string[]; outputPath: string }

/** Waits before an automatic retry: 2 s, then 6 s. */
export const RETRY_DELAYS_MS = [2000, 6000]

/** Errors a retry can't fix: retrying would only waste time. */
const PERMANENT = /No space left|Permission denied|Read-only file system|No such file/i

const projectDirOfRun = (runDir: string) => dirname(dirname(runDir))
const pngName = (i: number) => `frame_${String(i).padStart(3, '0')}.png`

/**
 * Runs export jobs one at a time in the main process (PLAN §7.4, revision 5). Every batch gets its own run
 * folder in the project's exports/. Its manifest (.reel/run.json) records exactly what was asked for —
 * frames, file names, settings, composited frame PNGs — and what happened, so failed or interrupted parts
 * can be re-run later, even after a restart. A failed part is retried automatically before it counts as failed.
 */
export class ExportQueue {
  private state: QueueState = { batchId: null, runDir: null, running: false, jobs: [] }
  private controllers = new Map<string, AbortController>()
  private listeners = new Set<Listener>()
  private partListeners = new Set<PartDoneListener>()
  private submitting = false
  private stopping = false

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Called once per part that finishes (after the manifest records it), on first runs and retries alike. */
  onPartDone(listener: PartDoneListener): () => void {
    this.partListeners.add(listener)
    return () => this.partListeners.delete(listener)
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

  /** One batch at a time. The guard is set before any await, so a double submit is refused. */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state.running || this.submitting) throw new Error('An export is already running')
    this.submitting = true
    try {
      return await fn()
    } finally {
      this.submitting = false
    }
  }

  /** Starts a new run of `batch`. Returns its id. */
  submit(batch: ExportBatch): Promise<string> {
    return this.exclusive(async () => {
      const dirInfo = await stat(batch.projectDir).catch(() => null)
      if (!dirInfo?.isDirectory()) throw new Error(`Project folder not found: ${batch.projectDir}`)
      const info = await probe(batch.sourcePath)
      const kf = batch.mode === 'copy' ? await assertOnKeyframes(batch.sourcePath, info, batch.jobs) : null

      const runDir = await createRunDir(batch.projectDir)
      try {
        const reel = join(runDir, '.reel')
        await Promise.all(batch.pngs.map((png, i) => writeAtomic(join(reel, pngName(i)), png)))
        await writeAtomic(join(reel, 'project.json'), JSON.stringify(batch.snapshot))
        const manifest: RunManifest = {
          format: 'reel-studio-run',
          version: 1,
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          finishedAt: null,
          status: 'running',
          projectName: batch.projectName,
          sourcePath: batch.sourcePath,
          mode: batch.mode,
          output: batch.output,
          videoRect: batch.videoRect,
          quality: batch.quality,
          encoder: batch.encoder,
          includeAudio: batch.includeAudio,
          audioFades: batch.audioFades,
          ...(batch.afterExport ? { afterExport: batch.afterExport } : {}),
          jobs: batch.jobs.map((j) => {
            const endFrame = Math.min(j.endFrame, info.frameCount)
            return {
              id: j.id,
              partIndex: j.partIndex,
              label: j.label,
              startFrame: j.startFrame,
              endFrame,
              fileName: j.fileName,
              frameFile: batch.mode === 'copy' ? null : pngName(j.pngIndex),
              status: 'waiting',
              attempts: 0,
              durationSec: ((endFrame - j.startFrame) * info.fps.den) / info.fps.num,
              ...(j.partNumber && j.partTotal ? { partNumber: j.partNumber, partTotal: j.partTotal } : {}),
            }
          }),
        }
        await writeManifest(runDir, manifest)
        await appendHistory(batch.projectDir, {
          type: 'export-started',
          message: `Export started: ${manifest.jobs.length} part(s), ${describe(manifest)}`,
          run: runDir,
        })
        return this.begin(runDir, manifest, info, manifest.jobs, kf?.videoStartOffset)
      } catch (err) {
        await rm(runDir, { recursive: true, force: true }) // nothing was exported; leave no empty run behind
        throw err
      }
    })
  }

  /**
   * Re-runs a run's unfinished parts (failed, cancelled, interrupted) with exactly the frames, names and
   * settings it was started with — into the same folder. Works for any past run, after a restart too.
   */
  retry(runDir: string): Promise<string> {
    return this.exclusive(async () => {
      const manifest = await readManifest(runDir)
      const todo = manifest.jobs.filter((j) => j.status !== 'done')
      if (!todo.length) throw new Error('Every part of this export is already done')
      if (!existsSync(manifest.sourcePath))
        throw new Error(`The video for this export is missing: ${manifest.sourcePath}`)
      const info = await probe(manifest.sourcePath)
      const kf = manifest.mode === 'copy' ? await assertOnKeyframes(manifest.sourcePath, info, todo) : null
      for (const job of todo) {
        if (job.frameFile && !existsSync(join(runDir, '.reel', job.frameFile)))
          throw new Error(`The saved design frame for ${job.label} is missing; export it again instead.`)
        job.status = 'waiting'
        delete job.error
      }
      // The GPU encoder it used may be gone (driver update, another machine): the CPU one does the
      // same frames and names, where retrying the missing one would only fail three times per part.
      let note = ''
      if (manifest.mode === 'reencode' && manifest.encoder !== 'libx264') {
        const available = await availableEncoders().catch(() => [] as string[])
        if (!available.includes(manifest.encoder)) {
          note = ` (${manifest.encoder} isn't available now: using the CPU encoder)`
          manifest.encoder = 'libx264'
        }
      }
      manifest.status = 'running'
      manifest.finishedAt = null
      await writeManifest(runDir, manifest)
      await appendHistory(projectDirOfRun(runDir), {
        type: 'export-retried',
        message: `Retrying ${todo.length} part(s): ${todo.map((j) => j.label).join(', ')}${note}`,
        run: runDir,
      })
      return this.begin(runDir, manifest, info, todo, kf?.videoStartOffset)
    })
  }

  private begin(
    runDir: string,
    manifest: RunManifest,
    info: MediaInfo,
    jobs: RunJob[],
    videoStartOffset?: number,
  ): string {
    const runs: Run[] = jobs.map((job) => {
      const outputPath = join(runDir, job.fileName)
      if (manifest.mode === 'copy') {
        const args = buildCopyArgs({
          sourcePath: manifest.sourcePath,
          fps: info.fps,
          startFrame: job.startFrame,
          endFrame: job.endFrame,
          includeAudio: manifest.includeAudio,
          outputPath,
          videoStartOffset,
        })
        return { job, args, outputPath }
      }
      const input: RenderJobInput = {
        source: {
          path: manifest.sourcePath,
          fps: info.fps,
          height: info.height,
          colorSpace: info.colorSpace,
          hasAudio: info.hasAudio,
          hdr: info.hdr,
        },
        startFrame: job.startFrame,
        endFrame: job.endFrame,
        output: manifest.output,
        videoRect: manifest.videoRect,
        framePngPath: join(runDir, '.reel', job.frameFile!),
        outputPath,
        quality: manifest.quality,
        includeAudio: manifest.includeAudio,
        audioFades: manifest.audioFades,
        encoder: manifest.encoder,
      }
      job.durationSec = jobDuration(input)
      return { job, args: buildFfmpegArgs(input), outputPath }
    })

    const batchId = randomUUID()
    this.state = {
      batchId,
      runDir,
      running: true,
      jobs: runs.map(({ job, outputPath }) => ({
        id: job.id,
        partIndex: job.partIndex,
        label: job.label,
        outputPath,
        status: 'waiting',
        progress: 0,
        etaSeconds: null,
        durationSec: job.durationSec,
        attempt: 0,
      })),
    }
    this.emit()
    void this.run(batchId, runDir, manifest, runs)
    return batchId
  }

  private async run(batchId: string, runDir: string, manifest: RunManifest, runs: Run[]): Promise<void> {
    const save = () => (this.stopping ? Promise.resolve() : writeManifest(runDir, manifest).catch(() => {}))
    for (const { job, args, outputPath } of runs) {
      if (this.state.batchId !== batchId || this.stopping) return
      const state = this.state.jobs.find((j) => j.id === job.id)
      if (!state || state.status !== 'waiting') {
        job.status = state?.status ?? 'cancelled'
        await save()
        continue
      }

      const controller = new AbortController()
      this.controllers.set(job.id, controller)
      for (let attempt = 1; ; attempt++) {
        job.attempts++
        job.status = 'rendering'
        this.patchJob(job.id, { status: 'rendering', progress: 0, attempt, error: undefined })
        this.emit()
        await save()

        let lastEmit = 0
        const result = await runFfmpeg(args, {
          durationSec: job.durationSec,
          outputPath,
          signal: controller.signal,
          onProgress: (p) => {
            const eta = p.speed && p.speed > 0 ? ((1 - p.fraction) * job.durationSec) / p.speed : null
            this.patchJob(job.id, { progress: p.fraction, etaSeconds: eta })
            const now = Date.now()
            if (now - lastEmit > 150) {
              lastEmit = now
              this.emit()
            }
          },
        })
        // A part that finished is recorded even while quitting (it would otherwise be deleted and redone).
        if (result.ok) {
          job.status = 'done'
          this.patchJob(job.id, { status: 'done', progress: 1, etaSeconds: 0 })
          break
        }
        if (this.stopping) return // quitting: the manifest stays "running" and is marked interrupted on launch

        if (result.cancelled) {
          job.status = 'cancelled'
          this.patchJob(job.id, { status: 'cancelled', etaSeconds: null })
          break
        }
        const error = result.stderrTail || `ffmpeg exited with ${result.exitCode}`
        if (attempt < MAX_ATTEMPTS && !PERMANENT.test(error)) {
          this.patchJob(job.id, {
            progress: 0,
            etaSeconds: null,
            error: `Attempt ${attempt} failed; retrying…`,
          })
          this.emit()
          if (await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 6000, controller.signal)) continue
          job.status = 'cancelled'
          this.patchJob(job.id, { status: 'cancelled', etaSeconds: null, error: undefined })
          break
        }
        job.status = 'error'
        job.error = error
        this.patchJob(job.id, { status: 'error', etaSeconds: null, error })
        break
      }
      this.controllers.delete(job.id)
      this.emit()
      await save()
      if (job.status === 'done')
        for (const l of this.partListeners) {
          try {
            l(runDir, manifest, job)
          } catch (err) {
            console.error('[reel] part-done listener:', err)
          }
        }
    }
    if (this.stopping) return

    manifest.status = runStatus(manifest)
    manifest.finishedAt = new Date().toISOString()
    await save()
    const summary = summarize(runDir, manifest)
    // Finished runs don't need their design frames any more (they can be large at 4K).
    if (manifest.status === 'done') await removeFrames(runDir)
    await appendHistory(projectDirOfRun(runDir), {
      type: 'export-finished',
      message:
        summary.unfinished === 0
          ? `Export finished: ${summary.done} part(s) in “${basename(runDir)}”`
          : `Export ${manifest.status}: ${summary.done} of ${summary.total} part(s) done, ${summary.unfinished} left`,
      run: runDir,
    }).catch(() => {})
    this.state.running = false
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

  /** On quit: stop without recording anything, so the run is found "interrupted" on the next launch. */
  shutdown(): void {
    this.stopping = true
    for (const c of this.controllers.values()) c.abort()
  }
}

async function assertOnKeyframes(
  sourcePath: string,
  info: MediaInfo,
  jobs: { label: string; startFrame: number; endFrame: number }[],
): Promise<KeyframeInfo> {
  // Fast split: every cut must be on a keyframe of a file verified to copy without losing frames.
  // Variable frame rate: frame numbers don't map to timestamps evenly, so cuts would lose frames.
  if (info.isVfr)
    throw new Error('This video has a variable frame rate, so it can only be split by re-encoding.')
  const kf = await analyseKeyframes(sourcePath, info)
  if (!kf.copyable) throw new Error(kf.reason ?? 'This video cannot be split without re-encoding')
  const allowed = new Set([...kf.keyframes, info.frameCount])
  const off = jobs.filter(
    (j) => !allowed.has(j.startFrame) || !allowed.has(Math.min(j.endFrame, info.frameCount)),
  )
  if (off.length)
    throw new Error(
      `Not on a keyframe: ${off.map((j) => j.label).join(', ')}. Snap the cuts to keyframes first.`,
    )
  return kf
}

function describe(m: RunManifest): string {
  if (m.mode === 'copy') return 'fast split (no re-encoding)'
  return `${m.output.width}×${m.output.height}, ${m.quality} quality, ${m.encoder}`
}

/** Resolves true after `ms`, or false as soon as `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function removeFrames(runDir: string): Promise<void> {
  const reel = join(runDir, '.reel')
  for (const name of await readdir(reel).catch(() => [] as string[]))
    if (name.endsWith('.png')) await rm(join(reel, name), { force: true })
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
