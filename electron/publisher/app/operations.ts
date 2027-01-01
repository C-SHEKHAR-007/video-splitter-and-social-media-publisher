import { eq, inArray } from 'drizzle-orm'
import { DateTime } from 'luxon'
import type { SchedulePlanView, VideoPatch } from '@shared/publishing'
import { runInTransaction, type Db } from '../core/db/client.js'
import { findPost, insertPost, listPosts, updatePostIfVersion } from '../core/db/platform-post-repository.js'
import { videos, type NewVideo, type PlatformPost, type Video } from '../core/db/schema.js'
import { updateVideoIfVersion } from '../core/db/video-repository.js'
import { isPostSubmitted, type PostState } from '../core/domain/platforms.js'
import { isLostPost } from '../core/domain/states.js'
import { isSubmitted, stateAfterActionChange } from '../core/domain/transitions.js'
import { dropPreparedUpload } from '../core/instagram/content-change.js'
import { POST_RESET } from '../core/instagram/retry.js'
import { instagramBlockers } from '../core/media/instagram-spec.js'
import { checkSpecFor } from '../core/media/publish-target.js'
import { hasSpecErrors } from '../core/media/reel-spec.js'
import { VIDEO_RESET } from '../core/publisher/publish-service.js'
import type { ScheduleOptions, SchedulePlan, ScheduleOrder } from '../core/scheduling/schedule-service.js'
import { MIN_SCHEDULE_LEAD_MS } from '../core/scheduling/windows.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import { instagramMaxSeconds } from './instagram-direct.js'

/** Instagram post states that can still be changed: UPLOADED keeps its container and only moves in time (P16). */
export const IG_EDITABLE: PostState[] = ['NEW', 'READY', 'HELD', 'FAILED', 'SKIPPED', 'UPLOADED']

export function todayIn(timezone: string, now: Date): string {
  return DateTime.fromJSDate(now).setZone(timezone).toFormat('yyyy-MM-dd')
}

export function scheduleOptions(
  pub: Publisher,
  o: { ids?: number[]; days?: number; limit?: number; order?: ScheduleOrder; reset?: boolean; from?: string },
): ScheduleOptions {
  const c = pub.config()
  const now = pub.now()
  const from = o.from ? DateTime.fromISO(o.from, { zone: c.publishing.timezone }) : null
  return {
    startDate: from?.isValid ? from.toFormat('yyyy-MM-dd') : todayIn(c.publishing.timezone, now),
    timezone: c.publishing.timezone,
    now,
    slots: c.publishing.slots,
    quotaPer24h: c.publishing.quotaPer24h,
    order: o.order,
    ids: o.ids,
    reset: o.reset,
    maxDays: o.days,
    limit: o.limit,
    // The app promises the chosen order: posts go out in it, Reels and Page videos alike.
    inOrder: true,
  }
}

/** `instagramMaxS`: the longest Reel Instagram takes now (90 s, or 15 min with video storage). */
export function planView(db: Db, plan: SchedulePlan, instagramMaxS: number): SchedulePlanView {
  const byId = new Map(
    plan.rows.length
      ? db
          .select()
          .from(videos)
          .where(
            inArray(
              videos.id,
              plan.rows.map((r) => r.id),
            ),
          )
          .all()
          .map((v) => [v.id, v])
      : [],
  )
  return {
    rows: plan.rows.map((r) => {
      const v = byId.get(r.id)
      return {
        videoId: r.id,
        filename: r.filename,
        target: r.target,
        at: r.at.toISOString(),
        hasCaption: Boolean(v?.caption?.trim()),
        instagramOk: (v?.durationS ?? 0) <= instagramMaxS + 0.5,
      }
    }),
    alreadyPlanned: plan.skipped.alreadyScheduled + plan.skipped.postNow,
    unscheduled: [
      ...plan.unassigned.map((u) => ({ videoId: u.id, filename: u.filename, reason: u.reason })),
      ...plan.skipped.specFailed.map((v) => ({
        videoId: v.id,
        filename: v.filename,
        reason: 'does not meet Facebook’s video specs',
      })),
    ],
  }
}

/**
 * The next `count` free Instagram times: the Reel slots, from `from` (default now), skipping times
 * other Instagram posts already use and keeping within the Instagram daily limit per day.
 */
export function freeInstagramSlots(
  pub: Publisher,
  count: number,
  from?: Date,
  exclude: number[] = [],
): Date[] {
  const c = pub.config()
  const tz = c.publishing.timezone
  const slots = c.publishing.slots.REEL.length ? c.publishing.slots.REEL : ['09:00', '14:00', '20:00']
  const earliest = Math.max((from ?? pub.now()).getTime(), pub.now().getTime() + MIN_SCHEDULE_LEAD_MS)
  const taken = listPosts(pub.db, 'instagram')
    .filter((p) => !exclude.includes(p.id) && p.scheduledAt && !['FAILED', 'SKIPPED'].includes(p.state))
    .map((p) => Math.floor(Date.parse(p.scheduledAt as string) / 60_000))
  const takenSet = new Set(taken)
  const perDay = new Map<string, number>()
  for (const m of taken) {
    const d = DateTime.fromMillis(m * 60_000)
      .setZone(tz)
      .toFormat('yyyy-MM-dd')
    perDay.set(d, (perDay.get(d) ?? 0) + 1)
  }
  const out: Date[] = []
  let day = DateTime.fromMillis(earliest).setZone(tz).startOf('day')
  for (let i = 0; i < 3650 && out.length < count; i++, day = day.plus({ days: 1 })) {
    const key = day.toFormat('yyyy-MM-dd')
    for (const slot of slots) {
      if (out.length >= count || (perDay.get(key) ?? 0) >= c.instagram.dailyLimit) break
      const [h, m] = slot.split(':').map(Number)
      const at = day.set({ hour: h ?? 0, minute: m ?? 0 })
      const ms = at.toMillis()
      if (ms < earliest || takenSet.has(Math.floor(ms / 60_000))) continue
      out.push(at.toJSDate())
      takenSet.add(Math.floor(ms / 60_000))
      perDay.set(key, (perDay.get(key) ?? 0) + 1)
    }
  }
  return out
}

/** Applies a patch from the window to one video (and its Instagram post) under optimistic locking. */
export function patchVideo(pub: Publisher, v: Video, patch: VideoPatch, expectedVersion: number): void {
  const fb: Partial<NewVideo> = {}
  const touchesFb =
    patch.caption !== undefined ||
    patch.hashtags !== undefined ||
    patch.title !== undefined ||
    patch.isAiGenerated !== undefined ||
    patch.action !== undefined ||
    patch.scheduledAt !== undefined ||
    patch.publishTarget !== undefined
  if (touchesFb && isSubmitted(v.state)) {
    // Content is shared with Instagram: still editable for Instagram when Facebook already has the video.
    const igOnlyContent =
      patch.action === undefined && patch.scheduledAt === undefined && patch.publishTarget === undefined
    const ig = findPost(pub.db, v.id, 'instagram')
    if (!igOnlyContent || !ig || !IG_EDITABLE.includes(ig.state))
      throw new UserError(`#${v.id} is already on Facebook (${v.state}); it can’t be changed here.`)
  }
  if (patch.caption !== undefined) {
    fb.caption = patch.caption?.trim() || null
    fb.captionSource = 'manual'
  }
  if (patch.hashtags !== undefined) fb.hashtags = normaliseTags(patch.hashtags)
  if (patch.title !== undefined) fb.title = patch.title?.trim() || null
  if (patch.isAiGenerated !== undefined) fb.isAiGenerated = patch.isAiGenerated
  if (patch.coverOffsetMs !== undefined) {
    // Instagram takes the cover when the post is prepared: once it is, the cover can't change.
    const ig = findPost(pub.db, v.id, 'instagram')
    if (ig && (isPostSubmitted(ig.state) || ig.containerId))
      throw new UserError(`#${v.id}’s Instagram post is already prepared; its cover can’t change.`)
    const lastMs = v.durationS ? Math.max(0, Math.floor(v.durationS * 1000) - 100) : null
    fb.coverOffsetMs =
      patch.coverOffsetMs === null
        ? null
        : lastMs === null
          ? patch.coverOffsetMs
          : Math.min(patch.coverOffsetMs, lastMs)
  }
  if (patch.publishTarget !== undefined && patch.publishTarget !== v.publishTarget) {
    fb.publishTarget = patch.publishTarget
    fb.targetSource = 'manual'
    if (v.mediaInfo) {
      const issues = checkSpecFor(patch.publishTarget, v.mediaInfo, v.fileSize, {
        reelMaxDurationS: pub.config().publishing.reelMaxDurationS,
        manual: true,
      })
      fb.specIssues = issues
      fb.specOk = !hasSpecErrors(issues)
    }
  }
  if (patch.action !== undefined || patch.scheduledAt !== undefined) {
    const action = patch.action === undefined ? v.action : patch.action
    const scheduledAt = patch.scheduledAt === undefined ? v.scheduledAt : patch.scheduledAt
    if (action === 'SCHEDULE' && !scheduledAt) throw new UserError('Pick a time to schedule it.')
    fb.action = action
    const planned = action === 'SCHEDULE' || action === 'POST_NOW'
    if (planned && isLostPost(v))
      throw new UserError(
        `#${v.id} is no longer on Facebook and may have been live. Check your Page; only “Send again” sends it once more.`,
      )
    // Without a plan there is no time either: a time left behind would count as "already scheduled".
    fb.scheduledAt =
      action === 'SCHEDULE' ? normaliseIso(scheduledAt) : action === 'SKIP' ? scheduledAt : null
    // Planning a failed video is a new try: from the start, as Retry does.
    if (planned && v.state === 'FAILED') Object.assign(fb, VIDEO_RESET, { state: 'READY' })
    else fb.state = stateAfterActionChange(v.state, action)
  }

  runInTransaction(pub.db, (tx) => {
    if (Object.keys(fb).length && !updateVideoIfVersion(tx, v.id, expectedVersion, fb))
      throw new UserError(
        `#${v.id} changed meanwhile (another window or the scheduler). Reload and try again.`,
      )
    const sameText =
      (fb.caption === undefined || fb.caption === v.caption) &&
      (fb.hashtags === undefined || JSON.stringify(fb.hashtags) === JSON.stringify(v.hashtags ?? []))
    if (!sameText) dropPreparedUpload(tx, v.id, pub.now())
    if (patch.instagram) patchInstagram(tx, v, patch.instagram, instagramMaxSeconds(pub))
  })
}

function patchInstagram(
  db: Db,
  v: Video,
  patch: NonNullable<VideoPatch['instagram']>,
  instagramMaxS: number,
): void {
  const existing = findPost(db, v.id, 'instagram')
  const action = patch.action === undefined ? (existing?.action ?? null) : patch.action
  const scheduledAt =
    patch.scheduledAt === undefined ? (existing?.scheduledAt ?? null) : normaliseIso(patch.scheduledAt)
  if (!existing && action === null) return
  if (existing && !IG_EDITABLE.includes(existing.state))
    throw new UserError(`#${v.id} is already being posted on Instagram (${existing.state}).`)
  const planned = action === 'POST_NOW' || action === 'SCHEDULE'
  if (planned && existing && isLostPost(existing))
    throw new UserError(
      `#${v.id} may already be on Instagram. Check your account; only “Send again” sends it once more.`,
    )
  if (action === 'SCHEDULE' && !scheduledAt) throw new UserError('Pick a time for Instagram.')
  if (planned && v.mediaInfo) {
    const blockers = instagramBlockers(v.mediaInfo, v.fileSize, instagramMaxS)
    if (blockers.length) throw new UserError(`Not possible on Instagram: ${blockers.join('; ')}`)
  }
  if (existing?.state === 'UPLOADED') {
    // Prepared already: only its time (or skipping it) may change; the container is kept.
    if (action !== 'SCHEDULE' && action !== 'SKIP' && action !== 'POST_NOW')
      throw new UserError(
        'An Instagram post that is already prepared can only be moved, posted now or skipped.',
      )
    if (
      !updatePostIfVersion(db, existing.id, existing.version, {
        action,
        scheduledAt: action === 'SKIP' ? existing.scheduledAt : scheduledAt,
        state: action === 'SKIP' ? 'SKIPPED' : 'UPLOADED',
      })
    )
      throw new UserError(`#${v.id}’s Instagram post changed meanwhile. Reload and try again.`)
    return
  }
  const state: PostState =
    action === 'SKIP'
      ? 'SKIPPED'
      : action !== null
        ? 'READY'
        : existing?.state === 'FAILED'
          ? 'FAILED'
          : 'NEW'
  const values = {
    action,
    scheduledAt: action === 'SCHEDULE' || action === 'SKIP' ? scheduledAt : null,
    state,
    // Planning a failed post is a new try, from the start. While it stays failed (or lost), why it did
    // is kept.
    ...(existing?.state === 'FAILED' && planned
      ? POST_RESET
      : existing && (state === 'FAILED' || isLostPost(existing))
        ? {}
        : { lastError: null }),
  }
  if (!existing) insertPost(db, { videoId: v.id, platform: 'instagram', ...values })
  else if (!updatePostIfVersion(db, existing.id, existing.version, values))
    throw new UserError(`#${v.id}’s Instagram post changed meanwhile. Reload and try again.`)
}

export function normaliseTags(tags: readonly string[]): string[] {
  const out: string[] = []
  for (const t of tags) {
    const tag = t.trim().replace(/^#+/, '').replace(/\s+/g, '')
    if (tag && !out.some((o) => o.toLowerCase() === tag.toLowerCase())) out.push(tag)
  }
  return out.slice(0, 30)
}

function normaliseIso(at: string | null): string | null {
  if (!at) return null
  const ms = Date.parse(at)
  if (Number.isNaN(ms)) throw new UserError(`Not a valid time: ${at}`)
  return new Date(ms).toISOString()
}

export function getVideoRow(pub: Publisher, id: number): Video {
  const v = pub.db.select().from(videos).where(eq(videos.id, id)).get()
  if (!v) throw new UserError(`Video #${id} not found.`)
  return v
}

/** An Instagram post that's due, spaced, or moved by the catch-up decision. */
export function retimePost(db: Db, p: PlatformPost, values: Partial<PlatformPost>): boolean {
  return updatePostIfVersion(db, p.id, p.version, values)
}
