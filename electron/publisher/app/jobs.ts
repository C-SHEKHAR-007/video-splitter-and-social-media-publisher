import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, lte } from 'drizzle-orm'
import type { JobDetail, JobFilter, JobKind, JobProgress, JobView } from '@shared/publishing'
import type { Db } from '../core/db/client.js'
import { jobEvents, jobs, type Job } from '../core/db/schema.js'
import type { EventLog } from './events.js'

/** Jobs that talk to Meta: one of each kind at a time, so a double click can't upload twice. */
const SHARED_LANE: Partial<Record<JobKind, string>> = { publish: 'facebook', reconcile: 'facebook' }
const SERIAL_KINDS: ReadonlySet<JobKind> = new Set([
  'publish',
  'reconcile',
  'instagram-cycle',
  'insights-sync',
  'reel-cli-import',
])

export type StartedBy = JobView['startedBy']

export interface JobContext {
  id: string
  signal: AbortSignal
  progress(p: JobProgress): void
  log(level: 'info' | 'warn' | 'error', message: string, videoId?: number | null): void
}

export interface JobSpec {
  kind: JobKind
  title: string
  startedBy: StartedBy
  params?: unknown
  /** Same key twice = the same job (a repeated click returns the first job). */
  idempotencyKey?: string
}

/** Thrown inside a job when it stopped because Cancel was pressed. */
export class JobCancelled extends Error {
  constructor() {
    super('Cancelled')
  }
}

const PROGRESS_EVERY_MS = 250

/**
 * Runs long work in the background, stores every job and its timeline in the database (so it survives
 * closing the window and restarting), and streams its changes as events.
 */
export class JobRunner {
  private controllers = new Map<string, AbortController>()
  private done = new Map<string, Promise<void>>()
  private lanes = new Map<string, Promise<void>>()
  private lastProgressAt = new Map<string, number>()
  private kinds = new Map<string, JobKind>()

  constructor(
    private readonly db: Db,
    private readonly events: EventLog,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** After a crash or quit: jobs that were queued or running become `interrupted`. Returns them. */
  markInterrupted(): Job[] {
    const stale = this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ['queued', 'running']))
      .all()
    if (stale.length) {
      const at = this.now().toISOString()
      this.db
        .update(jobs)
        .set({ status: 'interrupted', finishedAt: at, updatedAt: at, error: 'The app stopped while it ran' })
        .where(
          inArray(
            jobs.id,
            stale.map((j) => j.id),
          ),
        )
        .run()
    }
    return stale
  }

  start(spec: JobSpec, run: (ctx: JobContext) => Promise<unknown>): string {
    if (spec.idempotencyKey) {
      const existing = this.db.select().from(jobs).where(eq(jobs.idempotencyKey, spec.idempotencyKey)).get()
      if (existing) return existing.id
    }
    const id = randomUUID()
    const at = this.now().toISOString()
    this.db
      .insert(jobs)
      .values({
        id,
        kind: spec.kind,
        title: spec.title,
        status: 'queued',
        startedBy: spec.startedBy,
        params: spec.params ?? null,
        idempotencyKey: spec.idempotencyKey ?? null,
        createdAt: at,
        updatedAt: at,
      })
      .run()
    const controller = new AbortController()
    this.controllers.set(id, controller)
    this.kinds.set(id, spec.kind)
    this.emitJob(id)

    // Publish and reconcile touch the same Facebook rows (one lease owner per app): one lane, in turn.
    const lane = SHARED_LANE[spec.kind] ?? (SERIAL_KINDS.has(spec.kind) ? spec.kind : `job:${id}`)
    const previous = this.lanes.get(lane) ?? Promise.resolve()
    const finished = previous.then(() => this.execute(id, controller, run))
    this.lanes.set(lane, finished)
    this.done.set(id, finished)
    void finished.finally(() => {
      if (this.lanes.get(lane) === finished) this.lanes.delete(lane)
      this.controllers.delete(id)
      this.done.delete(id)
      this.lastProgressAt.delete(id)
      this.kinds.delete(id)
    })
    return id
  }

  /** Resolves when the job has finished (any outcome); immediately if it isn't running. */
  wait(id: string): Promise<void> {
    return this.done.get(id) ?? Promise.resolve()
  }

  /** Waits for every job that's queued or running (shutdown, tests). */
  async idle(): Promise<void> {
    while (this.done.size) await Promise.all([...this.done.values()])
  }

  /** A job of this kind is queued or running in this process. */
  isActive(kind: JobKind): boolean {
    return [...this.kinds.values()].includes(kind)
  }

  /** The jobs queued or running in this process. */
  active(): JobView[] {
    return [...this.kinds.keys()].map((id) => this.get(id)).filter((j): j is JobView => j !== null)
  }

  /** Stops at the next safe point (an upload in flight finishes or is left for reconcile). */
  cancel(id: string): boolean {
    const controller = this.controllers.get(id)
    if (!controller || controller.signal.aborted) return false
    controller.abort()
    const row = this.row(id)
    if (row?.status === 'queued') this.finish(id, 'cancelled', null, null)
    return true
  }

  cancelAll(): void {
    for (const id of this.controllers.keys()) this.cancel(id)
  }

  /** Newest first; `before` pages back by creation time. */
  list(limit = 100, filter: JobFilter = 'all', before?: string): JobView[] {
    const which =
      filter === 'running'
        ? inArray(jobs.status, ['running', 'queued'])
        : filter === 'failed'
          ? inArray(jobs.status, ['failed', 'interrupted'])
          : filter === 'mine'
            ? eq(jobs.startedBy, 'you')
            : filter === 'background'
              ? eq(jobs.startedBy, 'scheduler')
              : undefined
    return (
      this.db
        .select()
        .from(jobs)
        // "At or before": jobs made in the same millisecond aren't skipped (the window drops repeats).
        .where(and(which, before ? lte(jobs.createdAt, before) : undefined))
        .orderBy(desc(jobs.createdAt))
        .limit(limit)
        .all()
        .map(toView)
    )
  }

  /** What the job was started with (e.g. the video ids). */
  params(id: string): unknown {
    return this.row(id)?.params ?? null
  }

  get(id: string): JobView | null {
    const row = this.row(id)
    return row ? toView(row) : null
  }

  detail(id: string): JobDetail | null {
    const row = this.row(id)
    if (!row) return null
    const timeline = this.db
      .select()
      .from(jobEvents)
      .where(eq(jobEvents.jobId, id))
      .orderBy(jobEvents.id)
      .limit(2000)
      .all()
    return {
      ...toView(row),
      events: timeline.map((e) => ({
        id: e.id,
        at: e.at,
        level: e.level as 'info' | 'warn' | 'error',
        message: e.message,
        videoId: e.videoId,
      })),
    }
  }

  private row(id: string): Job | undefined {
    return this.db.select().from(jobs).where(eq(jobs.id, id)).get()
  }

  private async execute(
    id: string,
    controller: AbortController,
    run: (ctx: JobContext) => Promise<unknown>,
  ): Promise<void> {
    if (controller.signal.aborted) return // cancelled while queued
    const at = this.now().toISOString()
    this.db.update(jobs).set({ status: 'running', startedAt: at, updatedAt: at }).where(eq(jobs.id, id)).run()
    this.emitJob(id)
    const ctx: JobContext = {
      id,
      signal: controller.signal,
      progress: (p) => {
        this.db
          .update(jobs)
          .set({ progress: p, updatedAt: this.now().toISOString() })
          .where(eq(jobs.id, id))
          .run()
        const last = this.lastProgressAt.get(id) ?? 0
        const t = Date.now()
        if (t - last >= PROGRESS_EVERY_MS || p.done >= p.total) {
          this.lastProgressAt.set(id, t)
          this.emitJob(id)
        }
      },
      log: (level, message, videoId = null) => {
        const row = this.db
          .insert(jobEvents)
          .values({ jobId: id, level, message, videoId, at: this.now().toISOString() })
          .returning()
          .get()
        this.events.emit({
          type: 'job-event',
          jobId: id,
          event: { id: row.id, at: row.at, level, message, videoId },
        })
      },
    }
    try {
      const result = await run(ctx)
      this.finish(id, controller.signal.aborted ? 'cancelled' : 'succeeded', result ?? null, null)
    } catch (err) {
      if (err instanceof JobCancelled || controller.signal.aborted) this.finish(id, 'cancelled', null, null)
      else this.finish(id, 'failed', null, (err as Error).message || String(err))
    }
  }

  private finish(id: string, status: Job['status'], result: unknown, error: string | null): void {
    const at = this.now().toISOString()
    this.db
      .update(jobs)
      .set({ status, result, error, finishedAt: at, updatedAt: at })
      .where(eq(jobs.id, id))
      .run()
    this.emitJob(id)
  }

  private emitJob(id: string): void {
    const job = this.get(id)
    if (job) this.events.emit({ type: 'job', job })
  }
}

function toView(row: Job): JobView {
  return {
    id: row.id,
    kind: row.kind as JobKind,
    title: row.title,
    status: row.status,
    startedBy: row.startedBy as StartedBy,
    progress: (row.progress as JobProgress | null) ?? null,
    result: row.result ?? null,
    error: row.error,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  }
}
