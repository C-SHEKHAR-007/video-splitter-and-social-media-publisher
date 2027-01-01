import { and, inArray, isNull, lte, or } from 'drizzle-orm'
import type { AppConfig } from '../config/env.js'
import { isPublishingPaused } from '../db/app-state.js'
import type { Db } from '../db/client.js'
import { videos, type Video } from '../db/schema.js'
import { findVideoById, updateVideo } from '../db/video-repository.js'
import { isLostPost, type PublishTarget, type VideoState } from '../domain/states.js'
import { lastUploadAt, quotaFreesAt, quotaUsed, uploadsFreeAt, uploadsUsed } from '../scheduling/quota.js'
import { UserError } from '../utils/errors.js'
import { toIso } from '../utils/time.js'
import { validateVideo } from '../validation/validate-service.js'
import { decidePublish, type PublishDecision } from './decision.js'
import {
  publishOne,
  reconcileOne,
  stopsRun,
  type PublishOutcome,
  type PublisherDeps,
  type RunStop,
} from './publisher.js'

export interface PublishRunOptions {
  config: AppConfig
  ids?: number[]
  limit?: number
  targets?: PublishTarget[]
  draft?: boolean
  dryRun?: boolean
  /** Videos uploaded in parallel (default 1). */
  concurrency?: number
  /** Cancel: no new upload starts; uploads in flight finish (or are left for reconcile). */
  signal?: AbortSignal
}

export type PlannedDecision = PublishDecision | { kind: 'invalid'; reasons: string[] }

export interface PlanItem {
  video: Video
  decision: PlannedDecision
  outcome?: PublishOutcome
}

export interface PublishReport {
  reconciled: PublishOutcome[]
  pendingReconcile: Video[]
  items: PlanItem[]
  stopped?: { reason: RunStop; message: string }
  rateLimited: PublishTarget[]
}

export type PublishEvent =
  | { type: 'reconciled'; outcome: PublishOutcome; video: Video }
  | { type: 'waiting'; seconds: number }
  | { type: 'start'; video: Video; decision: PlannedDecision }
  | { type: 'done'; video: Video; decision: PlannedDecision; outcome: PublishOutcome }

const CANDIDATE_STATES: VideoState[] = ['READY', 'HELD', 'UPLOADING']
const DRAFT_STATES: VideoState[] = ['NEW', 'READY', 'HELD', 'UPLOADING']

/**
 * One publish run: settle pending videos, then submit eligible ones in order (POST_NOW first,
 * then by scheduled time). With `dryRun`, nothing is sent and nothing is written.
 */
export async function runPublish(
  deps: PublisherDeps,
  opts: PublishRunOptions,
  onEvent: (e: PublishEvent) => void = () => undefined,
): Promise<PublishReport> {
  const { db } = deps
  if (isPublishingPaused(db) && !opts.dryRun) {
    throw new UserError('Publishing is paused (Facebook error 368). Review the Page, then Resume publishing.')
  }
  if (opts.draft && !opts.ids?.length)
    throw new UserError('--draft needs --ids (drafts are for testing specific videos).')

  const report: PublishReport = { reconciled: [], pendingReconcile: [], items: [], rateLimited: [] }

  // 1. Settle anything whose outcome is pending (unless we are only drafting specific videos).
  report.pendingReconcile = findPendingReconcile(db, deps.now(), opts)
  if (!opts.dryRun) {
    for (const v of report.pendingReconcile) {
      const outcome = await reconcileOne(deps, v.id)
      report.reconciled.push(outcome)
      onEvent({ type: 'reconciled', outcome, video: v })
      if (stopsRun(outcome.stop)) {
        report.stopped = { reason: outcome.stop, message: outcome.message ?? '' }
        return report
      }
    }
  }

  // 2. Plan and submit, uploading up to `concurrency` videos at a time.
  const concurrency = opts.dryRun ? 1 : Math.max(1, opts.concurrency ?? 1)
  const running = new Set<Promise<void>>()
  // Uploads decided/in flight in this run but not yet counted in the DB (finish_sent_at unset).
  const reserved = { reels: 0, uploads: 0 }
  // Keep MIN_UPLOAD_GAP_SECONDS between uploads, also across runs.
  const gapMs = opts.config.publishing.minUploadGapSeconds * 1000
  let lastStart = lastUploadAt(db)?.getTime() ?? 0
  let submitted = 0
  // Read through a function: finished uploads set report.stopped asynchronously.
  const isStopped = (): boolean => report.stopped !== undefined || opts.signal?.aborted === true

  for (const video of findCandidates(db, deps.now(), opts)) {
    if (isStopped()) break
    const decision = await plan(db, video, deps.now(), opts, reserved)
    const item: PlanItem = { video, decision }
    report.items.push(item)
    const submits = decision.kind === 'now' || decision.kind === 'schedule' || decision.kind === 'draft'
    if (submits && report.rateLimited.includes(video.publishTarget)) {
      item.decision = { kind: 'hold', reason: 'rate limited earlier in this run', until: null }
      continue
    }
    if (opts.dryRun || !submits) {
      if (!opts.dryRun && decision.kind === 'hold') {
        updateVideo(db, video.id, {
          state: video.state === 'UPLOADING' ? 'UPLOADING' : 'HELD',
          nextAttemptAt: decision.until ? toIso(decision.until) : null,
        })
      }
      // The dry run counts Reels down too, so its plan matches what a real run would do.
      if (opts.dryRun && submits) {
        reserved.uploads += 1
        if (video.publishTarget === 'REEL') reserved.reels += 1
      }
      continue
    }
    if (opts.limit !== undefined && submitted >= opts.limit) {
      item.decision = { kind: 'skip', reason: `--limit ${opts.limit} reached` }
      continue
    }

    while (running.size >= concurrency) await Promise.race(running)
    if (isStopped()) {
      item.decision = { kind: 'skip', reason: 'run stopped' }
      break
    }
    if (report.rateLimited.includes(video.publishTarget)) {
      item.decision = { kind: 'hold', reason: 'rate limited earlier in this run', until: null }
      continue
    }

    const waitMs = lastStart + gapMs - deps.now().getTime()
    if (waitMs > 0) {
      onEvent({ type: 'waiting', seconds: Math.ceil(waitMs / 1000) })
      await deps.sleep(waitMs)
      if (isStopped()) {
        item.decision = { kind: 'skip', reason: 'run stopped' }
        break
      }
    }
    // Decided a while ago (earlier uploads, the gap): read it again and decide afresh, so a time moved
    // meanwhile is the one sent, and a time that slipped under Facebook's lead isn't.
    const fresh = findVideoById(db, video.id)
    const stillCandidate =
      fresh !== undefined &&
      fresh !== null &&
      (opts.draft ? DRAFT_STATES : CANDIDATE_STATES).includes(fresh.state) &&
      (opts.draft || fresh.action === 'POST_NOW' || fresh.action === 'SCHEDULE') &&
      (fresh.state !== 'UPLOADING' || !fresh.lockExpiresAt || fresh.lockExpiresAt < toIso(deps.now()))
    const now2 = stillCandidate ? await plan(db, fresh, deps.now(), opts, reserved) : null
    if (!now2 || !(now2.kind === 'now' || now2.kind === 'schedule' || now2.kind === 'draft')) {
      item.decision = now2 ?? { kind: 'skip', reason: 'changed meanwhile; the next run looks again' }
      if (now2?.kind === 'hold' && fresh)
        updateVideo(db, fresh.id, {
          state: fresh.state === 'UPLOADING' ? 'UPLOADING' : 'HELD',
          nextAttemptAt: now2.until ? toIso(now2.until) : null,
        })
      continue
    }
    item.decision = now2
    const decided = now2
    lastStart = deps.now().getTime()

    submitted += 1
    const isReel = video.publishTarget === 'REEL'
    reserved.uploads += 1
    if (isReel) reserved.reels += 1
    onEvent({ type: 'start', video, decision: decided })
    const task: Promise<void> = publishOne(deps, video.id, decided).then((outcome) => {
      // From here on the DB counts it (if FINISH was sent).
      reserved.uploads -= 1
      if (isReel) reserved.reels -= 1
      item.outcome = outcome
      onEvent({ type: 'done', video, decision: decided, outcome })
      if (stopsRun(outcome.stop) && !report.stopped) {
        report.stopped = { reason: outcome.stop, message: outcome.message ?? '' }
      }
      if (outcome.stop === 'rate_limit' && !report.rateLimited.includes(video.publishTarget)) {
        report.rateLimited.push(video.publishTarget)
      }
    })
    const tracked: Promise<void> = task.finally(() => running.delete(tracked))
    running.add(tracked)
  }
  await Promise.all(running)
  return report
}

async function plan(
  db: Db,
  video: Video,
  now: Date,
  opts: PublishRunOptions,
  reserved: { reels: number; uploads: number },
): Promise<PlannedDecision> {
  if (video.state !== 'UPLOADING') {
    const check = await validateVideo(video, { config: opts.config, now, facebookConnected: true })
    const errors = opts.draft
      ? check.errors.filter((e) => !e.startsWith('no action set') && !e.startsWith('scheduled_at'))
      : check.errors
    if (errors.length) return { kind: 'invalid', reasons: errors }
  }
  const used = quotaUsed(db, now)
  return decidePublish(video, {
    now,
    draft: opts.draft,
    reelQuotaLeft: opts.config.publishing.quotaPer24h - used - reserved.reels,
    reelQuotaFreesAt: quotaFreesAt(db, now),
    uploadsLeft: opts.config.publishing.dailyUploadLimit - uploadsUsed(db, now) - reserved.uploads,
    uploadsFreeAt: uploadsFreeAt(db, now),
  })
}

function findCandidates(db: Db, now: Date, opts: PublishRunOptions): Video[] {
  const nowIso = toIso(now)
  const rows = db
    .select()
    .from(videos)
    .where(inArray(videos.state, opts.draft ? DRAFT_STATES : CANDIDATE_STATES))
    .all()
    .filter(
      (v) =>
        (!opts.ids || opts.ids.includes(v.id)) && (!opts.targets || opts.targets.includes(v.publishTarget)),
    )
    .filter((v) => opts.draft || v.action === 'POST_NOW' || v.action === 'SCHEDULE')
    .filter((v) => v.state !== 'HELD' || !v.nextAttemptAt || v.nextAttemptAt <= nowIso)
    .filter((v) => v.state !== 'UPLOADING' || !v.lockExpiresAt || v.lockExpiresAt < nowIso)
  const rank = (v: Video) => (v.action === 'POST_NOW' ? 0 : 1)
  return rows.sort(
    (a, b) => rank(a) - rank(b) || (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? '') || a.id - b.id,
  )
}

/** Videos whose Facebook outcome must be (re)checked. */
export function findPendingReconcile(
  db: Db,
  now: Date,
  opts: Pick<PublishRunOptions, 'ids' | 'targets'> = {},
): Video[] {
  return db
    .select()
    .from(videos)
    .where(
      or(
        inArray(videos.state, ['FINISHING', 'PROCESSING']),
        and(inArray(videos.state, ['SCHEDULED']), lte(videos.scheduledAt, toIso(now))),
        // A "post now" Facebook reported as not yet public (no time to wait for): checked until it is.
        and(inArray(videos.state, ['SCHEDULED']), isNull(videos.scheduledAt)),
      ),
    )
    .all()
    .filter(
      (v) =>
        (!opts.ids || opts.ids.includes(v.id)) && (!opts.targets || opts.targets.includes(v.publishTarget)),
    )
}

/** What a clean new try starts from. */
export const VIDEO_RESET = {
  fbVideoId: null,
  fbPostId: null,
  fbPermalink: null,
  bytesUploaded: 0,
  submittedAs: null,
  missingSince: null,
  retryCount: 0,
  nextAttemptAt: null,
  lastError: null,
  lastErrorCode: null,
  lockedBy: null,
  lockExpiresAt: null,
} as const

/**
 * FAILED (and DRAFT) → READY so they can be published again. Returns the rows reset. Posts Facebook lost
 * may have been live: they are left out unless `confirmLost` (the person was warned and agreed).
 */
export function resetForRetry(
  db: Db,
  opts: { ids?: number[]; includeDrafts?: boolean; dryRun?: boolean; confirmLost?: boolean },
): Video[] {
  const states: VideoState[] = opts.includeDrafts ? ['FAILED', 'DRAFT'] : ['FAILED']
  const rows = db
    .select()
    .from(videos)
    .where(inArray(videos.state, states))
    .all()
    .filter((v) => (!opts.ids || opts.ids.includes(v.id)) && (opts.confirmLost || !isLostPost(v)))
  if (!opts.dryRun) {
    for (const v of rows) {
      updateVideo(db, v.id, {
        ...VIDEO_RESET,
        state: v.action ? 'READY' : 'NEW',
      })
    }
  }
  return rows
}
