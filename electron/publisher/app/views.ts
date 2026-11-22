import { DateTime } from 'luxon'
import { existsSync } from 'node:fs'
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import type {
  ActivityItem,
  AnalyticsView,
  AttentionItem,
  CalendarEntry,
  InstagramPostView,
  InstagramQueueItem,
  InstagramStatus,
  MetricSnapshot,
  NextPost,
  Overview,
  PipelineStage,
  PostState,
  ProjectPublishing,
  SchedulerState,
  VideoDetail,
  VideoFilter,
  VideoPage,
  VideoState,
  VideoSummary,
} from '@shared/publishing'
import { getAppState, isPublishingPaused } from '../core/db/app-state.js'
import {
  countPostsByState,
  listPosts,
  postsFreeAt,
  postsSentSince,
} from '../core/db/platform-post-repository.js'
import {
  auditEvents,
  platformPosts,
  postMetrics,
  publishAttempts,
  videos,
  type PlatformPost,
  type Video,
} from '../core/db/schema.js'
import { VIDEO_STATES } from '../core/domain/states.js'
import { isInstagramPaused, storedInstagramAccount } from '../core/instagram/connect-service.js'
import { runInstagramCycle } from '../core/instagram/cycle.js'
import { quotaFreesAt, quotaUsed, uploadsFreeAt, uploadsUsed } from '../core/scheduling/quota.js'
import { MIN_SCHEDULE_LEAD_MS } from '../core/scheduling/windows.js'
import type { Publisher } from './context.js'
import { directToken, instagramMode, instagramReady } from './instagram-direct.js'
import { isSubmitted } from '../core/domain/transitions.js'
import { episodeLabels, episodePlace } from './series-labels.js'
import { videoStorage } from './video-storage.js'

const DAY = 86_400_000
/** A Facebook video still "processing" this long after upload needs a look (P16). */
const STUCK_PROCESSING_MS = 2 * 3_600_000

// ---------------------------------------------------------------------------------------------- videos

export function postView(p: PlatformPost | undefined): InstagramPostView | null {
  if (!p) return null
  return {
    id: p.id,
    state: p.state,
    action: p.action,
    scheduledAt: p.scheduledAt,
    permalink: p.permalink,
    publishedAt: p.publishedAt,
    lastError: p.lastError,
    version: p.version,
  }
}

export function toSummary(v: Video, ig: PlatformPost | undefined): VideoSummary {
  return {
    id: v.id,
    filename: v.filename,
    filePath: v.filePath,
    fileExists: existsSync(v.filePath),
    durationS: v.durationS,
    width: v.width,
    height: v.height,
    state: v.state,
    target: v.publishTarget,
    action: v.action,
    scheduledAt: v.scheduledAt,
    caption: v.caption,
    hashtags: v.hashtags ?? [],
    title: v.title,
    isAiGenerated: v.isAiGenerated,
    specOk: v.specOk,
    lastError: v.lastError,
    fbPermalink: v.fbPermalink ? absoluteFbLink(v.fbPermalink) : null,
    publishedAt: v.publishedAt,
    instagram: postView(ig),
    source:
      v.sourceProject && v.sourceRun
        ? {
            project: v.sourceProject,
            run: v.sourceRun,
            part: v.sourcePart ?? 0,
            total: v.sourceTotal ?? 0,
            label: v.sourceLabel,
          }
        : null,
    instagramReady: v.instagramReady,
    version: v.version,
    createdAt: v.createdAt,
  }
}

function absoluteFbLink(link: string): string {
  return link.startsWith('http') ? link : `https://www.facebook.com${link.startsWith('/') ? '' : '/'}${link}`
}

function postsByVideo(pub: Publisher): Map<number, PlatformPost> {
  return new Map(listPosts(pub.db, 'instagram').map((p) => [p.videoId, p]))
}

export function summaries(pub: Publisher, ids: number[]): VideoSummary[] {
  if (!ids.length) return []
  const rows = pub.db.select().from(videos).where(inArray(videos.id, ids)).all()
  const ig = postsByVideo(pub)
  return rows.map((v) => toSummary(v, ig.get(v.id)))
}

export function listVideos(pub: Publisher, filter: VideoFilter = {}, cursor = 0, limit = 100): VideoPage {
  const ig = postsByVideo(pub)
  const q = filter.q?.trim().toLowerCase()
  const only = filter.ids ? new Set(filter.ids) : null
  const rows = pub.db
    .select()
    .from(videos)
    .orderBy(desc(videos.id))
    .all()
    .filter((v) => {
      const p = ig.get(v.id)
      if (only && !only.has(v.id)) return false
      if (
        q &&
        !`${v.filename} ${v.caption ?? ''} ${v.title ?? ''} ${v.sourceProject ?? ''}`
          .toLowerCase()
          .includes(q)
      )
        return false
      if (filter.states?.length && !filter.states.includes(v.state)) return false
      if (filter.target && v.publishTarget !== filter.target) return false
      if (filter.project && v.sourceProject !== filter.project) return false
      if (filter.run && v.sourceRun !== filter.run) return false
      if (filter.hasCaption !== undefined && Boolean(v.caption?.trim()) !== filter.hasCaption) return false
      if (filter.from && (!v.scheduledAt || v.scheduledAt < filter.from)) return false
      if (filter.to && (!v.scheduledAt || v.scheduledAt > filter.to)) return false
      switch (filter.instagram) {
        case 'none':
          return !p || p.state === 'SKIPPED'
        case 'planned':
          return Boolean(p && !['PUBLISHED', 'FAILED', 'SKIPPED'].includes(p.state))
        case 'published':
          return p?.state === 'PUBLISHED'
        case 'failed':
          return p?.state === 'FAILED'
        default:
          return true
      }
    })
  const page = rows.slice(cursor, cursor + limit)
  return {
    items: page.map((v) => toSummary(v, ig.get(v.id))),
    nextCursor: cursor + limit < rows.length ? cursor + limit : null,
    total: rows.length,
  }
}

export function videoDetail(pub: Publisher, id: number): VideoDetail | null {
  const v = pub.db.select().from(videos).where(eq(videos.id, id)).get()
  if (!v) return null
  const ig = pub.db.select().from(platformPosts).where(eq(platformPosts.videoId, id)).get()
  const attempts = pub.db
    .select()
    .from(publishAttempts)
    .where(eq(publishAttempts.videoId, id))
    .orderBy(desc(publishAttempts.id))
    .limit(100)
    .all()
  const metrics = pub.db
    .select()
    .from(postMetrics)
    .where(eq(postMetrics.videoId, id))
    .orderBy(desc(postMetrics.capturedAt))
    .limit(50)
    .all()
  return {
    ...toSummary(v, ig),
    reelMaxDurationS: pub.config().publishing.reelMaxDurationS,
    episode: episodePlace(pub, pub.db.select().from(videos).all(), v.id),
    specIssues: (v.specIssues ?? []).map((i) => ({
      code: i.code,
      message: i.message,
      blocking: i.level === 'error',
    })),
    media: {
      videoCodec: v.videoCodec,
      audioCodec: v.audioCodec,
      audioSampleRate: v.audioSampleRate,
      fps: v.fps,
      bitrate: v.bitrate,
      container: v.container,
      fileSize: v.fileSize,
    },
    attempts: attempts.map((a) => ({
      at: a.startedAt,
      step: a.step,
      outcome: a.outcome ?? 'running',
      platform: a.platform,
      detail: a.message,
    })),
    activity: activity(pub, { videoId: id }),
    metrics: metrics.map((m): MetricSnapshot => ({
      platform: m.platform as MetricSnapshot['platform'],
      capturedAt: m.capturedAt,
      metrics: m.metrics,
    })),
  }
}

export function activity(pub: Publisher, opts: { before?: number; videoId?: number } = {}): ActivityItem[] {
  const where = [
    opts.before ? lt(auditEvents.id, opts.before) : undefined,
    opts.videoId ? eq(auditEvents.videoId, opts.videoId) : undefined,
  ].filter((w) => w !== undefined)
  return pub.db
    .select()
    .from(auditEvents)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(auditEvents.id))
    .limit(200)
    .all()
    .map((a) => ({
      id: a.id,
      at: a.at,
      actor: a.actor as ActivityItem['actor'],
      action: a.action,
      videoId: a.videoId,
      platform: a.platform,
      message: a.message,
    }))
}

// ---------------------------------------------------------------------------------------------- catch-up

/** Instagram posts more overdue than the grace period: the scheduler won't post them in a burst. */
/**
 * Facebook posts planned for a time that has passed (or is under Facebook's 10-minute scheduling lead)
 * but never handed to Facebook: they won't go out by themselves. Catch-up re-times or skips them.
 */
export function overdueFacebook(pub: Publisher): Video[] {
  const cutoff = pub.now().getTime() + MIN_SCHEDULE_LEAD_MS
  return pub.db
    .select()
    .from(videos)
    .all()
    .filter(
      (v) =>
        v.action === 'SCHEDULE' &&
        v.scheduledAt !== null &&
        Date.parse(v.scheduledAt) < cutoff &&
        (v.state === 'READY' || v.state === 'HELD'),
    )
}

/**
 * Facebook posts that are planned (a time, or "post now") but still only in Reel Studio. Facebook
 * schedules natively, so once they are sent the app can be closed; until then nothing goes out.
 */
export function pendingFacebook(pub: Publisher): Video[] {
  const cutoff = pub.now().getTime() + MIN_SCHEDULE_LEAD_MS
  return pub.db
    .select()
    .from(videos)
    .all()
    .filter(
      (v) =>
        v.state === 'READY' &&
        (v.action === 'POST_NOW' ||
          (v.action === 'SCHEDULE' && v.scheduledAt !== null && Date.parse(v.scheduledAt) >= cutoff)),
    )
}

export function overdueInstagram(pub: Publisher): PlatformPost[] {
  const now = pub.now().getTime()
  const graceMs = pub.config().instagram.catchupGraceMinutes * 60_000
  return listPosts(pub.db, 'instagram').filter(
    (p) =>
      p.action === 'SCHEDULE' &&
      p.scheduledAt !== null &&
      Date.parse(p.scheduledAt) < now - graceMs &&
      ['READY', 'HELD', 'UPLOADING', 'UPLOADED'].includes(p.state),
  )
}

// ---------------------------------------------------------------------------------------------- overview

export function overview(pub: Publisher, scheduler: SchedulerState): Overview {
  const { db } = pub
  const now = pub.now()
  const config = pub.config()
  const all = db.select().from(videos).all()
  const counts = Object.fromEntries(VIDEO_STATES.map((s) => [s, 0])) as Record<VideoState, number>
  for (const v of all) counts[v.state] += 1
  const posts = listPosts(db, 'instagram')
  const page = pub.page()
  const ig = storedInstagramAccount(db)
  const setUp = Boolean(config.facebook.appId && config.facebook.appSecret && page)

  const next: NextPost[] = []
  const labels = episodeLabels(pub, all)
  const fbNext = all
    .filter(
      (v) =>
        ['READY', 'HELD', 'SCHEDULED', 'UPLOADING', 'PROCESSING'].includes(v.state) &&
        v.scheduledAt &&
        v.scheduledAt > now.toISOString(),
    )
    .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
    .slice(0, 5)
  for (const v of fbNext)
    next.push({
      videoId: v.id,
      filename: v.filename,
      label: labels.get(v.id) ?? null,
      at: v.scheduledAt ?? '',
      platform: 'facebook',
    })
  const byId = new Map(all.map((v) => [v.id, v]))
  const igNext = posts
    .filter(
      (p) =>
        ['READY', 'HELD', 'UPLOADING', 'UPLOADED'].includes(p.state) &&
        p.action === 'SCHEDULE' &&
        p.scheduledAt &&
        p.scheduledAt > now.toISOString(),
    )
    .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
    .slice(0, 5)
  for (const p of igNext)
    next.push({
      videoId: p.videoId,
      filename: byId.get(p.videoId)?.filename ?? `#${p.videoId}`,
      label: labels.get(p.videoId) ?? null,
      at: p.scheduledAt ?? '',
      platform: 'instagram',
    })

  const freesAt = (d: Date | null) => (d ? d.toISOString() : null)
  return {
    setUp,
    account: {
      pageName: page?.pageName ?? null,
      pageId: page?.pageId ?? null,
      instagram: ig?.username ?? null,
    },
    counts,
    total: all.length,
    instagramCounts: countPostsByState(db, 'instagram'),
    quotas: {
      uploads: {
        used: uploadsUsed(db, now),
        limit: config.publishing.dailyUploadLimit,
        freesAt: freesAt(uploadsFreeAt(db, now)),
      },
      reels: {
        used: quotaUsed(db, now),
        limit: config.publishing.quotaPer24h,
        freesAt: freesAt(quotaFreesAt(db, now)),
      },
      instagram: {
        used: postsSentSince(db, 'instagram', now),
        limit: config.instagram.dailyLimit,
        freesAt: freesAt(postsFreeAt(db, 'instagram', now)),
      },
    },
    paused: {
      facebook: isPublishingPaused(db) ? (getAppState(db, 'paused_reason') ?? 'paused') : null,
      instagram: isInstagramPaused(db) ? (getAppState(db, 'instagram_paused_reason') ?? 'paused') : null,
    },
    next: next.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 6),
    attention: attention(pub, all, posts, scheduler),
    scheduler,
    pipeline: pipeline(all, posts),
  }
}

function pipeline(all: Video[], posts: PlatformPost[]): PipelineStage[] {
  const fb = (states: VideoState[]) => all.filter((v) => states.includes(v.state)).length
  const ig = (states: PostState[]) => posts.filter((p) => states.includes(p.state)).length
  return [
    { key: 'library', facebook: fb(['NEW']), instagram: ig(['NEW']) },
    { key: 'scheduled', facebook: fb(['READY', 'HELD']), instagram: ig(['READY', 'HELD']) },
    {
      key: 'uploading',
      facebook: fb(['UPLOADING', 'FINISHING']),
      instagram: ig(['UPLOADING', 'PUBLISHING']),
    },
    { key: 'processing', facebook: fb(['PROCESSING', 'SCHEDULED']), instagram: ig(['UPLOADED']) },
    { key: 'live', facebook: fb(['PUBLISHED']), instagram: ig(['PUBLISHED']) },
  ]
}

function attention(
  pub: Publisher,
  all: Video[],
  posts: PlatformPost[],
  scheduler: SchedulerState,
): AttentionItem[] {
  const { db } = pub
  const config = pub.config()
  const out: AttentionItem[] = []
  const now = pub.now().getTime()
  const ids = (rows: Array<{ id: number }>) => rows.map((r) => r.id).slice(0, 200)

  // Two clocks: the screens show the computer's time, posts are timed in TIMEZONE. They must agree.
  const system = systemTimezone()
  if (system && !sameClock(system, config.publishing.timezone, pub.now()))
    out.push({
      kind: 'timezone',
      severity: 'warn',
      title: `Posts are timed in ${config.publishing.timezone}, but this computer is set to ${system}`,
      detail:
        'Reel Studio shows your computer’s time, so posts would go out at other hours than you see. Use one timezone for both.',
    })

  // Instagram on its own direct login doesn't need Facebook: then Facebook set-up is only a suggestion.
  const fbOptional = instagramMode(pub) === 'direct'
  if (!config.facebook.appId || !config.facebook.appSecret)
    out.push({
      kind: 'setup',
      severity: fbOptional ? 'info' : 'warn',
      title: fbOptional ? 'Facebook is not set up (optional)' : 'Publishing is not set up',
      detail: 'Add your Meta app ID and secret in Settings → Publishing, or import from reel-cli.',
    })
  else if (!pub.page()) {
    const pageId = getAppState(db, 'page_id')
    out.push(
      pageId
        ? {
            kind: 'token',
            severity: 'error',
            title: 'The Page token is missing',
            detail: 'The keychain has no token for the connected Page. Connect with Facebook again.',
          }
        : {
            kind: 'setup',
            severity: fbOptional ? 'info' : 'warn',
            title: fbOptional ? 'No Facebook Page connected (optional)' : 'No Facebook Page connected',
            detail: 'Facebook screen → Connect with Facebook.',
          },
    )
  }
  const igMode = instagramMode(pub)
  if (igMode === 'direct') {
    const expires = Date.parse(getAppState(db, 'instagram_token_expires') ?? '')
    if (!directToken(pub))
      out.push({
        kind: 'instagram-login',
        severity: 'error',
        title: 'The Instagram login has expired',
        detail: 'Instagram posts wait until you log in again (Instagram screen → Log in to Instagram).',
      })
    else if (Number.isFinite(expires) && expires - now < 7 * 24 * 3_600_000)
      out.push({
        kind: 'instagram-login',
        severity: 'warn',
        title: `The Instagram login ends ${pub.when(new Date(expires))}`,
        detail: 'It could not be renewed automatically. Log in to Instagram again before then.',
      })
    if (!videoStorage(pub))
      out.push({
        kind: 'instagram-storage',
        severity: 'warn',
        title: 'Instagram needs video storage',
        detail:
          'With the direct Instagram login, Instagram fetches each video from your storage (S3 / R2 or Azure). Set it up on the Instagram screen.',
      })
  } else if (igMode === 'page' && !pub.page() && getAppState(db, 'page_id') === undefined)
    out.push({
      kind: 'instagram-login',
      severity: 'warn',
      title: 'Instagram is linked through a Facebook Page that is no longer connected',
      detail: 'Connect the Page again, or log in to Instagram directly (Instagram screen).',
    })
  if (isPublishingPaused(db))
    out.push({
      kind: 'paused',
      severity: 'error',
      title: 'Facebook publishing is paused',
      detail: `${getAppState(db, 'paused_reason') ?? 'Facebook blocked an upload'}. Review the Page in Meta Business Suite, then Resume publishing.`,
    })
  if (isInstagramPaused(db))
    out.push({
      kind: 'instagram-paused',
      severity: 'error',
      title: 'Instagram publishing is paused',
      detail: `${getAppState(db, 'instagram_paused_reason') ?? 'Instagram blocked a post'}. Wait, then Resume publishing on the Instagram screen.`,
    })
  const overdue = overdueInstagram(pub)
  if (overdue.length)
    out.push({
      kind: 'overdue',
      severity: 'warn',
      title: `${overdue.length} Instagram post(s) missed their time`,
      detail:
        'They were due while the app was closed. Reschedule them to free slots, post them spaced out, or skip them.',
      count: overdue.length,
      videoIds: overdue.map((p) => p.videoId),
    })
  const fbOverdue = overdueFacebook(pub)
  if (fbOverdue.length)
    out.push({
      kind: 'facebook-overdue',
      severity: 'warn',
      title: `${fbOverdue.length} Facebook post(s) missed their time`,
      detail:
        'They were never sent to Facebook, so they did not go out. Reschedule them to free slots, post them spaced out, or skip them.',
      count: fbOverdue.length,
      videoIds: ids(fbOverdue),
    })
  // Planned posts without a caption can't go out: Facebook refuses them at the check before the
  // upload and Instagram skips them at their time. Say so before then.
  const hasCaption = (v: Video) => Boolean(v.caption?.trim())
  const fbPlanned = (v: Video) =>
    ['NEW', 'READY', 'HELD'].includes(v.state) && (v.action === 'POST_NOW' || v.action === 'SCHEDULE')
  const igPlanned = new Set(
    posts
      .filter(
        (p) =>
          ['NEW', 'READY', 'HELD', 'UPLOADED'].includes(p.state) &&
          (p.action === 'POST_NOW' || p.action === 'SCHEDULE'),
      )
      .map((p) => p.videoId),
  )
  const noCaption = all.filter((v) => !hasCaption(v) && (fbPlanned(v) || igPlanned.has(v.id)))
  if (noCaption.length)
    out.push({
      kind: 'no-caption',
      severity: 'warn',
      title: `${noCaption.length} planned post(s) have no caption`,
      detail:
        'Facebook won’t take them and Instagram skips them at their time. Add a caption (or a caption template) first.',
      count: noCaption.length,
      videoIds: ids(noCaption),
    })
  // Planned posts sharing one caption: episode numbers forgotten (and Meta may treat repeats as spam).
  const byCaption = new Map<string, Video[]>()
  for (const v of all)
    if (hasCaption(v) && (fbPlanned(v) || igPlanned.has(v.id)) && !isSubmitted(v.state)) {
      const c = v.caption!.trim()
      byCaption.set(c, [...(byCaption.get(c) ?? []), v])
    }
  const [shared] = [...byCaption.entries()]
    .filter(([, g]) => g.length >= 3)
    .sort((a, b) => b[1].length - a[1].length)
  if (shared)
    out.push({
      kind: 'same-caption',
      severity: 'warn',
      title: `${shared[1].length} planned posts share the same caption`,
      detail: `“${shared[0].length > 60 ? `${shared[0].slice(0, 60)}…` : shared[0]}”. Give each its episode number so followers can tell them apart.`,
      count: shared[1].length,
      videoIds: ids(shared[1]),
      caption: shared[0],
    })
  const igTouched = new Set(posts.filter((p) => p.action || p.state !== 'NEW').map((p) => p.videoId))
  const unplanned = all.filter(
    (v) => v.state === 'NEW' && !v.action && !igTouched.has(v.id) && existsSync(v.filePath),
  )
  if (unplanned.length)
    out.push({
      kind: 'unplanned',
      severity: 'info',
      title: `${unplanned.length} video(s) not planned yet`,
      detail: 'They have no time on Facebook or Instagram. Auto-schedule them into your posting slots.',
      count: unplanned.length,
      videoIds: ids(unplanned),
    })
  const fbPending = pendingFacebook(pub).filter(hasCaption)
  if (fbPending.length && pub.page() && !isPublishingPaused(db)) {
    const next = fbPending
      .map((v) => (v.action === 'POST_NOW' ? now : Date.parse(v.scheduledAt ?? '')))
      .sort((a, b) => a - b)[0]!
    out.push({
      kind: 'facebook-pending',
      severity: config.autopilot ? 'info' : next - now < 24 * 3_600_000 ? 'warn' : 'info',
      title: config.autopilot
        ? `Sending ${fbPending.length} planned post(s) to Facebook`
        : `${fbPending.length} planned Facebook post(s) not sent to Facebook yet`,
      detail: config.autopilot
        ? 'Autopilot hands them over in the background; Facebook then posts each one at its time.'
        : `The next is due ${pub.when(new Date(next))}. Send them now (Publish plan) and Facebook posts each one at its time, even with Reel Studio closed, or turn on autopilot.`,
      count: fbPending.length,
      videoIds: ids(fbPending),
    })
  }
  const failed = all.filter((v) => v.state === 'FAILED')
  if (failed.length)
    out.push({
      kind: 'failed',
      severity: 'error',
      title: `${failed.length} Facebook upload(s) failed`,
      detail: 'Open them to see why, then Retry.',
      count: failed.length,
      videoIds: ids(failed),
    })
  const igFailed = posts.filter((p) => p.state === 'FAILED')
  if (igFailed.length)
    out.push({
      kind: 'instagram-failed',
      severity: 'error',
      title: `${igFailed.length} Instagram post(s) failed`,
      detail: 'Open them to see why, then Retry on the Instagram screen.',
      count: igFailed.length,
      videoIds: igFailed.map((p) => p.videoId),
    })
  const held = all.filter((v) => v.state === 'HELD')
  if (held.length)
    out.push({
      kind: 'held',
      severity: 'info',
      title: `${held.length} video(s) held`,
      detail: config.autopilot
        ? 'Autopilot uploads them as the daily limits free up.'
        : 'Waiting for the daily limits or Facebook’s scheduling window. Publish them again later, or turn on autopilot.',
      count: held.length,
      videoIds: ids(held),
    })
  const stuck = all.filter(
    (v) =>
      v.state === 'PROCESSING' && v.finishSentAt && now - Date.parse(v.finishSentAt) > STUCK_PROCESSING_MS,
  )
  if (stuck.length)
    out.push({
      kind: 'stuck',
      severity: 'warn',
      title: `${stuck.length} video(s) still processing on Facebook after 2 hours`,
      detail:
        'Facebook has not finished them. Check again (reconcile), or look at them in Meta Business Suite.',
      count: stuck.length,
      videoIds: ids(stuck),
    })
  const missing = all.filter((v) => ['NEW', 'READY', 'HELD'].includes(v.state) && !existsSync(v.filePath))
  if (missing.length)
    out.push({
      kind: 'missing-files',
      severity: 'warn',
      title: `${missing.length} video file(s) are missing`,
      detail: 'They were moved or deleted; they can’t be uploaded.',
      count: missing.length,
      videoIds: ids(missing),
    })
  const newer = olderRunParts(all)
  if (newer.length)
    out.push({
      kind: 'newer-export',
      severity: 'info',
      title: `${newer.length} unposted part(s) have a newer export`,
      detail: 'A newer export of the same project exists. Skip the older parts if you don’t want both.',
      count: newer.length,
      videoIds: ids(newer),
    })
  if (scheduler.lastError)
    out.push({
      kind: 'scheduler',
      severity: 'error',
      title: 'The scheduler stopped',
      detail: scheduler.lastError,
    })
  else if (scheduler.blockedBy)
    out.push({
      kind: 'scheduler',
      severity: 'warn',
      title: 'Another program is publishing',
      detail: `${scheduler.blockedBy}. Stop it so the two never post at the same time.`,
    })
  return out
}

/** Unposted parts of a run when the same project has a newer run with registered parts. */
function olderRunParts(all: Video[]): Video[] {
  const latest = new Map<string, string>()
  for (const v of all)
    if (v.sourceProject && v.sourceRun && (latest.get(v.sourceProject) ?? '') < v.sourceRun)
      latest.set(v.sourceProject, v.sourceRun)
  return all.filter(
    (v) =>
      v.sourceProject &&
      v.sourceRun &&
      v.sourceRun < (latest.get(v.sourceProject) ?? '') &&
      ['NEW', 'READY', 'HELD'].includes(v.state),
  )
}

// ---------------------------------------------------------------------------------------------- calendar

export function calendar(pub: Publisher, from: string, to: string): CalendarEntry[] {
  const out: CalendarEntry[] = []
  const inRange = (at: string | null): at is string => Boolean(at && at >= from && at <= to)
  const all = pub.db.select().from(videos).all()
  const byId = new Map(all.map((v) => [v.id, v]))
  const labels = episodeLabels(pub, all)
  for (const v of all) {
    const at = v.state === 'PUBLISHED' ? (v.publishedAt ?? v.scheduledAt) : v.scheduledAt
    if (!inRange(at) || v.state === 'SKIPPED') continue
    out.push({
      videoId: v.id,
      filename: v.filename,
      label: labels.get(v.id) ?? null,
      platform: 'facebook',
      at,
      state: v.state,
      target: v.publishTarget,
      movable: ['NEW', 'READY', 'HELD', 'FAILED'].includes(v.state),
    })
  }
  for (const p of listPosts(pub.db, 'instagram')) {
    const at = p.state === 'PUBLISHED' ? (p.publishedAt ?? p.scheduledAt) : p.scheduledAt
    if (!inRange(at) || p.state === 'SKIPPED') continue
    const v = byId.get(p.videoId)
    out.push({
      videoId: p.videoId,
      filename: v?.filename ?? `#${p.videoId}`,
      label: labels.get(p.videoId) ?? null,
      platform: 'instagram',
      at,
      state: p.state,
      target: v?.publishTarget ?? 'REEL',
      movable: ['NEW', 'READY', 'HELD', 'FAILED', 'UPLOADED'].includes(p.state),
    })
  }
  return out.sort((a, b) => a.at.localeCompare(b.at))
}

// ---------------------------------------------------------------------------------------------- instagram

export async function instagramStatus(pub: Publisher): Promise<InstagramStatus> {
  const { db } = pub
  const acct = storedInstagramAccount(db)
  const now = pub.now()
  const config = pub.config()
  const freesAt = postsFreeAt(db, 'instagram', now)
  const base: InstagramStatus = {
    connected: Boolean(acct),
    username: acct?.username ?? null,
    igUserId: acct?.igUserId ?? null,
    paused: isInstagramPaused(db) ? (getAppState(db, 'instagram_paused_reason') ?? 'paused') : null,
    counts: countPostsByState(db, 'instagram'),
    quota: {
      used: postsSentSince(db, 'instagram', now),
      limit: config.instagram.dailyLimit,
      freesAt: freesAt ? freesAt.toISOString() : null,
    },
    queue: [],
    overdue: [],
  }
  const overdueIds = new Set(overdueInstagram(pub).map((p) => p.id))
  const videosById = new Map(
    db
      .select()
      .from(videos)
      .all()
      .map((v) => [v.id, v]),
  )
  const posts = listPosts(db, 'instagram').filter((p) => p.state !== 'NEW')
  let plan = new Map<
    number,
    { next: InstagramQueueItem['next']; reason: string | null; until: string | null }
  >()
  if (acct && instagramReady(pub)) {
    // A dry run asks the cycle what it would do with each post and why (no network, no writes).
    const report = await runInstagramCycle(pub.instagramDeps(), { config, dryRun: true })
    plan = new Map(
      report.items.map((i) => [
        i.post.id,
        {
          next: i.action,
          reason: i.reason ?? null,
          until: i.until?.toISOString() ?? null,
        },
      ]),
    )
  }
  for (const p of posts) {
    const v = videosById.get(p.videoId)
    const planned = plan.get(p.id)
    const item: InstagramQueueItem = {
      videoId: p.videoId,
      filename: v?.filename ?? `#${p.videoId}`,
      state: p.state,
      action: p.action,
      dueAt: p.scheduledAt,
      next:
        p.state === 'PUBLISHED'
          ? 'done'
          : p.state === 'FAILED'
            ? 'failed'
            : p.state === 'SKIPPED'
              ? 'skipped'
              : (planned?.next ?? 'wait'),
      reason: overdueIds.has(p.id)
        ? 'missed its time while the app was closed'
        : (planned?.reason ?? p.lastError),
      until: overdueIds.has(p.id) ? null : (planned?.until ?? null),
    }
    if (overdueIds.has(p.id)) base.overdue.push(item)
    else base.queue.push(item)
  }
  base.queue.sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))
  return base
}

// ---------------------------------------------------------------------------------------------- projects

export function projectPublishing(pub: Publisher, project: string): ProjectPublishing {
  const rows = pub.db.select().from(videos).where(eq(videos.sourceProject, project)).all()
  const ig = postsByVideo(pub)
  const fbScheduled = rows.filter((v) =>
    ['READY', 'HELD', 'SCHEDULED', 'UPLOADING', 'PROCESSING', 'FINISHING'].includes(v.state),
  )
  const posts = rows.map((v) => ig.get(v.id)).filter((p): p is PlatformPost => Boolean(p))
  return {
    project,
    parts: rows.length,
    queued: rows.filter((v) => v.state === 'NEW').length,
    facebook: {
      scheduled: fbScheduled.length,
      published: rows.filter((v) => v.state === 'PUBLISHED').length,
    },
    instagram: {
      scheduled: posts.filter((p) =>
        ['READY', 'HELD', 'UPLOADING', 'UPLOADED', 'PUBLISHING'].includes(p.state),
      ).length,
      published: posts.filter((p) => p.state === 'PUBLISHED').length,
    },
    byPart: rows
      .sort(
        (a, b) =>
          (a.sourceRun ?? '').localeCompare(b.sourceRun ?? '') || (a.sourcePart ?? 0) - (b.sourcePart ?? 0),
      )
      .map((v) => ({
        run: v.sourceRun ?? '',
        part: v.sourcePart ?? 0,
        videoId: v.id,
        facebook: v.state,
        instagram: ig.get(v.id)?.state ?? null,
      })),
  }
}

// ---------------------------------------------------------------------------------------------- analytics

export function analytics(pub: Publisher, days: number): AnalyticsView {
  const { db } = pub
  const now = pub.now()
  const config = pub.config()
  const since = new Date(now.getTime() - days * DAY).toISOString()
  const all = db.select().from(videos).all()
  const posts = listPosts(db, 'instagram')
  const tz = config.publishing.timezone
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz })

  const fbLive = all.filter((v) => v.state === 'PUBLISHED' && v.publishedAt && v.publishedAt >= since)
  const igLive = posts.filter((p) => p.state === 'PUBLISHED' && p.publishedAt && p.publishedAt >= since)

  const dayKeys: string[] = []
  for (let i = days - 1; i >= 0; i--) dayKeys.push(dayOf(new Date(now.getTime() - i * DAY).toISOString()))
  const byDay = new Map(dayKeys.map((d) => [d, { day: d, facebook: 0, instagram: 0 }]))
  for (const v of fbLive) {
    const d = byDay.get(dayOf(v.publishedAt ?? ''))
    if (d) d.facebook += 1
  }
  for (const p of igLive) {
    const d = byDay.get(dayOf(p.publishedAt ?? ''))
    if (d) d.instagram += 1
  }

  // Latest metrics per (video, platform).
  const latest = new Map<string, Record<string, number>>()
  for (const m of db.select().from(postMetrics).orderBy(postMetrics.capturedAt).all())
    latest.set(`${m.videoId}:${m.platform}`, m.metrics)
  const viewsOf = (videoId: number, platform: string) => {
    const m = latest.get(`${videoId}:${platform}`)
    return m ? (m.views ?? m.plays ?? m.blue_reels_play_count ?? 0) : null
  }

  const heatmap = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
  const place = (iso: string, weight: number) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso))
    const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(
      parts.find((p) => p.type === 'weekday')?.value ?? '',
    )
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
    const row = heatmap[wd]
    if (row && hour >= 0 && hour < 24) row[hour] = (row[hour] ?? 0) + weight
  }
  for (const v of fbLive) place(v.publishedAt ?? '', viewsOf(v.id, 'facebook') ?? 1)
  for (const p of igLive) place(p.publishedAt ?? '', viewsOf(p.videoId, 'instagram') ?? 1)

  const bucket = (s: number | null) =>
    s === null
      ? 'unknown'
      : s <= 15
        ? '≤15 s'
        : s <= 30
          ? '16–30 s'
          : s <= 60
            ? '31–60 s'
            : s <= 90
              ? '61–90 s'
              : '> 90 s'
  const formats = new Map<string, { label: string; posts: number; views: number; withViews: number }>()
  for (const v of fbLive) {
    const label = `${v.publishTarget === 'REEL' ? 'Reel' : 'Page video'} · ${bucket(v.durationS)}`
    const f = formats.get(label) ?? { label, posts: 0, views: 0, withViews: 0 }
    f.posts += 1
    const views = viewsOf(v.id, 'facebook')
    if (views !== null) {
      f.views += views
      f.withViews += 1
    }
    formats.set(label, f)
  }

  const failures = new Map<string, number>()
  for (const v of all.filter((x) => x.state === 'FAILED'))
    failures.set(reasonOf(v.lastError), (failures.get(reasonOf(v.lastError)) ?? 0) + 1)
  for (const p of posts.filter((x) => x.state === 'FAILED'))
    failures.set(reasonOf(p.lastError), (failures.get(reasonOf(p.lastError)) ?? 0) + 1)

  const uploads = new Map(dayKeys.map((d) => [d, 0]))
  for (const v of all)
    if (v.finishSentAt && v.finishSentAt >= since) {
      const d = dayOf(v.finishSentAt)
      if (uploads.has(d)) uploads.set(d, (uploads.get(d) ?? 0) + 1)
    }

  const toLive = fbLive
    .filter((v) => v.sourceRun && v.publishedAt)
    .map((v) => (Date.parse(v.publishedAt ?? '') - Date.parse(v.createdAt)) / 60_000)
    .filter((m) => m >= 0)

  const top: AnalyticsView['topPosts'] = []
  for (const [key, m] of latest) {
    const [id, platform] = key.split(':')
    const v = all.find((x) => x.id === Number(id))
    if (!v) continue
    top.push({
      videoId: v.id,
      filename: v.filename,
      platform: platform as 'facebook' | 'instagram',
      views: m.views ?? m.plays ?? m.blue_reels_play_count ?? 0,
    })
  }

  const projects = new Map<string, { project: string; parts: number; facebook: number; instagram: number }>()
  const igByVideo = new Map(posts.map((p) => [p.videoId, p]))
  for (const v of all.filter((x) => x.sourceProject)) {
    const key = v.sourceProject ?? ''
    const p = projects.get(key) ?? { project: key, parts: 0, facebook: 0, instagram: 0 }
    p.parts += 1
    if (v.state === 'PUBLISHED') p.facebook += 1
    if (igByVideo.get(v.id)?.state === 'PUBLISHED') p.instagram += 1
    projects.set(key, p)
  }

  return {
    days,
    posted: { facebook: fbLive.length, instagram: igLive.length },
    byDay: [...byDay.values()],
    heatmap,
    formats: [...formats.values()]
      .map((f) => ({
        label: f.label,
        posts: f.posts,
        avgViews: f.withViews ? Math.round(f.views / f.withViews) : null,
      }))
      .sort((a, b) => b.posts - a.posts),
    failures: [...failures.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    uploadsPerDay: [...uploads.entries()].map(([day, n]) => ({
      day,
      uploads: n,
      limit: config.publishing.dailyUploadLimit,
    })),
    avgMinutesToLive: toLive.length ? Math.round(toLive.reduce((a, b) => a + b, 0) / toLive.length) : null,
    topPosts: top.sort((a, b) => b.views - a.views).slice(0, 10),
    projects: [...projects.values()].sort((a, b) => b.parts - a.parts),
    insightsAvailable: latest.size > 0,
    lastInsightsSync: pub.settings.get('app.lastInsightsSync') ?? null,
  }
}

function reasonOf(error: string | null): string {
  if (!error) return 'unknown'
  return (
    error
      .replace(/\(.*?\)/g, '')
      .replace(/#\d+/g, '')
      .trim()
      .slice(0, 80) || 'unknown'
  )
}

/** The computer's timezone (the window shows times in it). */
export function systemTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

/** Two timezone names that keep the same clock (now and half a year on, for daylight saving). */
export function sameClock(a: string, b: string, now: Date): boolean {
  if (a === b) return true
  const at = (zone: string, d: DateTime) => d.setZone(zone)
  const t0 = DateTime.fromJSDate(now)
  const t1 = t0.plus({ months: 6 })
  const za = at(a, t0)
  const zb = at(b, t0)
  if (!za.isValid || !zb.isValid) return true
  return za.offset === zb.offset && at(a, t1).offset === at(b, t1).offset
}
