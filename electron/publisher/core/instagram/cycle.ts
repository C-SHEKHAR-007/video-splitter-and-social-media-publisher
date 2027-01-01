import type { AppConfig } from '../config/env.js'
import { getAppState } from '../db/app-state.js'
import { lastPostSentAt, listPosts, postsFreeAt, postsSentSince } from '../db/platform-post-repository.js'
import type { PlatformPost, Video } from '../db/schema.js'
import { findVideoById } from '../db/video-repository.js'
import { waitsForConnection } from '../domain/states.js'
import { isInstagramPaused } from './connect-service.js'
import {
  prepareInstagramPost,
  publishInstagramPost,
  reconcileInstagramPost,
  type InstagramDeps,
  type InstagramOutcome,
} from './publisher.js'

export type CycleAction = 'reconcile' | 'publish' | 'prepare' | 'wait'

export interface CycleItem {
  post: PlatformPost
  video: Video | undefined
  action: CycleAction
  dueAt: Date
  /** Why it waits, or what it waits for. */
  reason?: string
  until?: Date
  outcome?: InstagramOutcome
}

export interface CycleReport {
  items: CycleItem[]
  paused?: string
  stopped?: { reason: 'fatal' | 'pause' | 'offline'; message: string }
}

export interface CycleOptions {
  config: AppConfig
  dryRun?: boolean
  ids?: number[]
  /** Heavy work (re-encode + upload) per cycle, so a worker tick stays short. */
  maxPreparesPerCycle?: number
  /** How often posts that fall due are looked for while a video is being prepared (default 30 s). */
  dueCheckMs?: number
  /** Cancel: stops before the next step. */
  signal?: AbortSignal
}

const HOUR = 3_600_000

/**
 * One Instagram pass. Instagram has no native scheduling, so posts are prepared (uploaded and
 * processed) up to INSTAGRAM_PREPARE_HOURS before their time and published by the cycle that runs at
 * or after that time. Order: settle lost publishes → publish what is due → prepare what is coming.
 */
export async function runInstagramCycle(
  deps: InstagramDeps,
  opts: CycleOptions,
  onEvent: (item: CycleItem) => void = () => undefined,
): Promise<CycleReport> {
  const { db } = deps
  const report: CycleReport = { items: [] }
  if (isInstagramPaused(db)) {
    report.paused = getAppState(db, 'instagram_paused_reason') ?? 'paused'
    if (!opts.dryRun) return report
  }

  const now = deps.now()
  const prepareMs = opts.config.instagram.prepareHours * HOUR
  const posts = listPosts(db, 'instagram').filter(
    (p) =>
      (!opts.ids || opts.ids.includes(p.videoId)) && (p.action === 'POST_NOW' || p.action === 'SCHEDULE'),
  )
  // POST_NOW is due at once; createdAt only orders it. It comes from the wall clock, so cap it at `now`.
  const dueOf = (p: PlatformPost) =>
    p.action === 'SCHEDULE' && p.scheduledAt
      ? new Date(p.scheduledAt)
      : new Date(Math.min(Date.parse(p.createdAt), now.getTime()))
  const item = (p: PlatformPost, action: CycleAction, extra: Partial<CycleItem> = {}): CycleItem => ({
    post: p,
    video: findVideoById(db, p.videoId),
    action,
    dueAt: dueOf(p),
    ...extra,
  })

  // 1. Publishes whose outcome is unknown.
  for (const p of posts.filter((x) => x.state === 'PUBLISHING')) {
    const again =
      p.nextAttemptAt && p.publishSentAt && p.nextAttemptAt > p.publishSentAt ? p.nextAttemptAt : null
    if (again && Date.parse(again) > now.getTime())
      report.items.push(item(p, 'wait', { reason: 'checking whether it was posted', until: new Date(again) }))
    else report.items.push(item(p, 'reconcile'))
  }

  // 2. Publish: prepared and due, within the daily limit and the gap between posts.
  let used = postsSentSince(db, 'instagram', now)
  let lastSent = lastPostSentAt(db, 'instagram')?.getTime() ?? 0
  const gapMs = opts.config.publishing.minUploadGapSeconds * 1000
  const uploaded = posts
    .filter((x) => x.state === 'UPLOADED')
    .sort((a, b) => dueOf(a).getTime() - dueOf(b).getTime())
  for (const p of uploaded) {
    if (dueOf(p) > now) {
      report.items.push(item(p, 'wait', { reason: 'ready, publishes at its time', until: dueOf(p) }))
    } else if (p.nextAttemptAt && new Date(p.nextAttemptAt) > now) {
      // Held back after an error (a rate limit): not retried before its time.
      report.items.push(
        item(p, 'wait', { reason: 'waiting before trying again', until: new Date(p.nextAttemptAt) }),
      )
    } else if (used >= opts.config.instagram.dailyLimit) {
      report.items.push(
        item(p, 'wait', {
          reason: 'Instagram daily limit reached',
          until: postsFreeAt(db, 'instagram', now) ?? undefined,
        }),
      )
    } else if (lastSent + gapMs > now.getTime()) {
      report.items.push(
        item(p, 'wait', { reason: 'keeping the gap between posts', until: new Date(lastSent + gapMs) }),
      )
    } else {
      report.items.push(item(p, 'publish'))
      used += 1
      lastSent = now.getTime()
    }
  }

  // 3. Prepare: due within the prepare window (POST_NOW immediately).
  let prepares = 0
  const maxPrepares = opts.maxPreparesPerCycle ?? 3
  const pending = posts
    .filter((x) => x.state === 'READY' || x.state === 'HELD' || x.state === 'UPLOADING')
    .filter((x) => x.state !== 'HELD' || !x.nextAttemptAt || Date.parse(x.nextAttemptAt) <= now.getTime())
    .filter((x) => x.state !== 'UPLOADING' || !x.lockExpiresAt || Date.parse(x.lockExpiresAt) < now.getTime())
    .sort((a, b) => dueOf(a).getTime() - dueOf(b).getTime())
  for (const p of pending) {
    const startAt = new Date(dueOf(p).getTime() - prepareMs)
    if (waitsForConnection(p, now))
      report.items.push(
        item(p, 'wait', {
          reason: 'no connection, trying again',
          until: new Date(p.nextAttemptAt as string),
        }),
      )
    else if (startAt > now)
      report.items.push(item(p, 'wait', { reason: 'prepared closer to its time', until: startAt }))
    else if (prepares >= maxPrepares)
      report.items.push(item(p, 'wait', { reason: 'next cycle (prepare limit per cycle)' }))
    else {
      report.items.push(item(p, 'prepare'))
      prepares += 1
    }
  }

  if (opts.dryRun) return report

  const settle = (it: CycleItem, outcome: InstagramOutcome) => {
    it.outcome = outcome
    onEvent(it)
    if (outcome.stop === 'fatal' || outcome.stop === 'pause' || outcome.stop === 'offline')
      report.stopped ??= { reason: outcome.stop, message: outcome.message ?? '' }
  }

  /**
   * Posts that fell due since this cycle planned its work: preparing (a long re-encode, a big upload)
   * must not make them miss their time. Same limit, gap and catch-up rule as the plan above.
   */
  const publishNewlyDue = async () => {
    const at = deps.now()
    const graceMs = opts.config.instagram.catchupGraceMinutes * 60_000
    for (const p of listPosts(db, 'instagram')) {
      if (report.stopped || opts.signal?.aborted) return
      if (p.state !== 'UPLOADED' || p.action !== 'SCHEDULE' || !p.scheduledAt) continue
      if (opts.ids && !opts.ids.includes(p.videoId)) continue
      const late = at.getTime() - Date.parse(p.scheduledAt)
      if (late < 0 || late > graceMs) continue
      if (p.nextAttemptAt && Date.parse(p.nextAttemptAt) > at.getTime()) continue
      if (postsSentSince(db, 'instagram', at) >= opts.config.instagram.dailyLimit) return
      if ((lastPostSentAt(db, 'instagram')?.getTime() ?? 0) + gapMs > at.getTime()) return
      const it = item(p, 'publish')
      const outcome = await publishInstagramPost(deps, p.id)
      report.items.push(it)
      settle(it, outcome)
    }
  }

  // Run the actions in order (a copy: posts that fall due meanwhile are added to the report).
  for (const it of [...report.items]) {
    if (it.action === 'wait') continue
    if (report.stopped || opts.signal?.aborted) break
    const id = it.post.id
    if (it.action === 'reconcile') settle(it, await reconcileInstagramPost(deps, id))
    else if (it.action === 'publish') settle(it, await publishInstagramPost(deps, id))
    else {
      let done = false
      const work = prepareInstagramPost(deps, id).finally(() => (done = true))
      for (;;) {
        await within(work, opts.dueCheckMs ?? 30_000)
        if (done) break
        await publishNewlyDue()
      }
      settle(it, await work)
      if (!report.stopped) await publishNewlyDue()
    }
  }
  return report
}

/** Waits for `work`, at most `ms`. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise((resolve) => (timer = setTimeout(resolve, ms)))
  await Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}
