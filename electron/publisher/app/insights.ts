import { z } from 'zod'
import { listPosts } from '../core/db/platform-post-repository.js'
import { postMetrics, videos } from '../core/db/schema.js'
import { classifyError, isOffline } from '../core/facebook/errors.js'
import { FacebookApiError, type GraphClient } from '../core/facebook/graph-client.js'
import { eq } from 'drizzle-orm'
import { noteAccepted, noteRejected } from './access.js'
import type { Publisher } from './context.js'
import { instagramMode } from './instagram-direct.js'
import type { JobContext } from './jobs.js'

/*
 * Metric names on Graph API v26 (Meta renames them; Instagram replaced "plays" with "views").
 * A metric Meta no longer knows fails the whole request (#100), so a failed batch is retried one
 * metric at a time and the names that work are kept.
 */
// post_impressions_unique is gone for Reels (#100 on v26, checked 2026-11-23).
export const FB_REEL_METRICS = [
  'blue_reels_play_count',
  'post_video_avg_time_watched',
  'post_video_social_actions',
]
// total_video_impressions_unique is gone too (#100 on v26, checked 2026-11-23).
export const FB_VIDEO_METRICS = ['total_video_views', 'total_video_avg_time_watched']
export const IG_REEL_METRICS = [
  'views',
  'reach',
  'likes',
  'comments',
  'shares',
  'saved',
  'total_interactions',
  'ig_reels_avg_watch_time',
]

const InsightsSchema = z
  .object({
    data: z
      .array(
        z
          .object({
            name: z.string(),
            values: z.array(z.object({ value: z.unknown() }).loose()).optional(),
            total_value: z.object({ value: z.unknown() }).loose().optional(),
          })
          .loose(),
      )
      .default([]),
  })
  .loose()

const DAY = 86_400_000
/** Failed reads of one post's insights before it is left alone. */
const MAX_FAILURES = 3

type Platform = 'facebook' | 'instagram'

/**
 * Meta says the token may not read insights at all (read_insights / instagram_manage_insights
 * missing): no use asking for the other posts.
 */
export function isAccessError(err: unknown): boolean {
  return (
    err instanceof FacebookApiError &&
    (err.details.code === 200 || (err.details.code === 10 && /permission/i.test(err.message)))
  )
}

const isUnknownMetric = (err: unknown) =>
  err instanceof FacebookApiError && err.details.code === 100 && err.details.subcode !== 33

/**
 * Nothing to do with the post: no connection, a rate limit, Meta blocking calls, a dead login. The run
 * stops (every other post would answer the same) and no post is blamed.
 */
function stopReason(err: unknown): string | null {
  if (isOffline(err)) return 'no connection to Meta'
  if (isAccessError(err)) return null
  const cls = classifyError(err)
  if (cls === 'rate_limit') return 'Meta’s rate limit is reached'
  if (cls === 'pause') return 'Meta blocks the requests for now'
  const code = err instanceof FacebookApiError ? err.details.code : undefined
  return code === 190 || code === 102 ? 'Meta refused the login' : null
}

/** Which metrics Meta answers for one kind of post, learnt during a run. */
interface Learnt {
  /** Refused by a post that gave its other numbers: Meta dropped the name, it isn't asked for again. */
  unknown: Set<string>
  /** Given by some post: never counted as unknown, whatever another post says. */
  works: Set<string>
}

/**
 * One post's numbers. `learnt` carries over to the next post of the same kind only what this one proves:
 * a post that refuses everything says something about itself, not about the names. No numbers at all is a
 * failure, so the post isn't read again every run.
 */
async function readMetrics(
  client: GraphClient,
  path: string,
  token: string,
  wanted: string[],
  learnt: Learnt,
): Promise<Record<string, number>> {
  const metrics = wanted.filter((m) => !learnt.unknown.has(m))
  const some = (out: Record<string, number>) => {
    const names = Object.keys(out)
    if (!names.length) throw new Error('Meta returned no numbers for this post')
    for (const m of names) learnt.works.add(m)
    return out
  }
  const parse = (res: z.infer<typeof InsightsSchema>) => {
    const out: Record<string, number> = {}
    for (const m of res.data) {
      const raw = m.values?.[0]?.value ?? m.total_value?.value
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
      if (Number.isFinite(n)) out[m.name] = n
      else if (raw && typeof raw === 'object')
        out[m.name] = Object.values(raw as Record<string, unknown>).reduce<number>(
          (a, b) => a + (typeof b === 'number' ? b : 0),
          0,
        )
    }
    return out
  }
  try {
    return some(parse(await client.get(path, { metric: metrics.join(',') }, InsightsSchema, { token })))
  } catch (err) {
    // 100/33: the post itself is gone (deleted on Meta) — a failure, not a metric Meta renamed.
    if (!isUnknownMetric(err)) throw err
    if (metrics.length === 1) throw err
    const out: Record<string, number> = {}
    const refused: string[] = []
    for (const m of metrics) {
      try {
        Object.assign(out, parse(await client.get(path, { metric: m }, InsightsSchema, { token })))
      } catch (one) {
        // Meta answers #100 for a whole batch when a permission is missing: the single read says so.
        if (isAccessError(one) || stopReason(one)) throw one
        if (isUnknownMetric(one)) refused.push(m)
        // otherwise this metric isn't available for this post
      }
    }
    const numbers = some(out)
    for (const m of refused) if (!learnt.works.has(m)) learnt.unknown.add(m)
    return numbers
  }
}

/** One number for "views", whichever name Meta used. */
export function viewsOf(m: Record<string, number>): number | undefined {
  return m.views ?? m.blue_reels_play_count ?? m.total_video_views ?? m.plays
}

/**
 * Reads views, reach and engagement of posts made in the last 90 days (recent ones every run, older
 * ones once a day), and stores a snapshot per post. Needs read_insights / instagram_manage_insights.
 */
export async function syncInsights(
  pub: Publisher,
  ctx: JobContext,
  opts: { retryFailed?: boolean } = {},
): Promise<{ posts: number; failed: number; noAccess: Platform[]; stopped: string | null }> {
  const page = pub.requirePage()
  const client = pub.client()
  const now = pub.now().getTime()
  const since = new Date(now - 90 * DAY).toISOString()
  const lastSnapshot = new Map<string, number>()
  for (const m of pub.db.select().from(postMetrics).all())
    lastSnapshot.set(
      `${m.videoId}:${m.platform}`,
      Math.max(lastSnapshot.get(`${m.videoId}:${m.platform}`) ?? 0, Date.parse(m.capturedAt)),
    )
  // Posts whose insights keep failing (deleted on Meta, say) are left alone after a few tries.
  // (Counts from before 1.0.1 also blamed posts for being offline or rate limited: they start over.)
  let failures: Record<string, number> = {}
  try {
    const kept = JSON.parse(pub.settings.get('app.insightsFailures') ?? '{}') as {
      v?: number
      posts?: Record<string, number>
    }
    if (!opts.retryFailed && kept.v === 2) failures = kept.posts ?? {}
  } catch {
    failures = {}
  }
  // A platform that said "no permission" waits for access to be granted again (Sync now tries anyway).
  let noAccess = new Set<Platform>()
  try {
    if (!opts.retryFailed)
      noAccess = new Set(JSON.parse(pub.settings.get('app.insightsNoAccess') ?? '[]') as Platform[])
  } catch {
    noAccess = new Set()
  }
  const due = (videoId: number, platform: string, publishedAt: string) => {
    if ((failures[`${videoId}:${platform}`] ?? 0) >= MAX_FAILURES) return false
    const last = lastSnapshot.get(`${videoId}:${platform}`) ?? 0
    const age = now - Date.parse(publishedAt)
    return now - last > (age < 7 * DAY ? 6 * 3_600_000 : DAY)
  }

  const fb = pub.db
    .select()
    .from(videos)
    .where(eq(videos.state, 'PUBLISHED'))
    .all()
    .filter(
      (v) => v.fbVideoId && v.publishedAt && v.publishedAt >= since && due(v.id, 'facebook', v.publishedAt),
    )
  // Instagram insights come through the Page token; a direct Instagram login has no insights permission.
  const ig = (
    instagramMode(pub) === 'direct' || noAccess.has('instagram') ? [] : listPosts(pub.db, 'instagram')
  ).filter(
    (p) =>
      p.state === 'PUBLISHED' &&
      p.mediaId &&
      p.publishedAt &&
      p.publishedAt >= since &&
      due(p.videoId, 'instagram', p.publishedAt),
  )
  const total = fb.length + ig.length
  let done = 0
  let failed = 0
  let readSome = false
  const capturedAt = pub.now().toISOString()
  let stopped: string | null = null
  // Per kind of post: what a Page video refuses says nothing about Reels.
  const learnt = new Map<string, Learnt>()
  const learntFor = (kind: string): Learnt => {
    const l = learnt.get(kind) ?? { unknown: new Set<string>(), works: new Set<string>() }
    learnt.set(kind, l)
    return l
  }
  /** True when the run must stop because of this answer (not the post's fault). */
  const stops = (err: unknown): boolean => {
    stopped = stopReason(err)
    if (!stopped) return false
    ctx.log('warn', `Stopped: ${stopped} (${(err as Error).message}). The rest is read next time.`)
    if (
      err instanceof FacebookApiError &&
      (err.details.code === 190 || err.details.code === 102) &&
      noteRejected(pub, 'facebook', err.message)
    )
      pub.notify('Facebook connection problem', err.message, 'error', { screen: 'facebook' })
    return true
  }
  const lost = (platform: Platform, err: unknown) => {
    noAccess.add(platform)
    const name = platform === 'facebook' ? 'Facebook' : 'Instagram'
    ctx.log(
      'warn',
      `${name} doesn't let Reel Studio read the numbers: ${(err as Error).message}. Grant access again in Analytics.`,
    )
  }
  const save = (videoId: number, platform: string, metrics: Record<string, number>) => {
    const views = viewsOf(metrics)
    pub.db
      .insert(postMetrics)
      .values({
        videoId,
        platform,
        capturedAt,
        metrics: views === undefined ? metrics : { ...metrics, views },
      })
      .run()
  }
  for (const v of fb) {
    if (ctx.signal.aborted || noAccess.has('facebook')) break
    ctx.progress({ done, total, current: v.filename, phase: 'Facebook' })
    try {
      const read = (list: string[]) =>
        readMetrics(
          client,
          `${v.fbVideoId}/video_insights`,
          page.token,
          list,
          learntFor(`${v.publishTarget}:${list === FB_REEL_METRICS ? 'reel' : 'video'}`),
        )
      // Facebook makes a vertical Page video a Reel: its numbers are then under the Reel names.
      const metrics =
        v.publishTarget === 'REEL'
          ? await read(FB_REEL_METRICS)
          : await read(FB_VIDEO_METRICS).catch((err: unknown) => {
              if (isAccessError(err) || stopReason(err)) throw err
              return read(FB_REEL_METRICS)
            })
      save(v.id, 'facebook', metrics)
      readSome = true
      noAccess.delete('facebook')
      delete failures[`${v.id}:facebook`]
    } catch (err) {
      if (isAccessError(err)) {
        lost('facebook', err)
        break
      }
      if (stops(err)) break
      failed += 1
      failures[`${v.id}:facebook`] = (failures[`${v.id}:facebook`] ?? 0) + 1
      ctx.log('warn', `Facebook insights for #${v.id}: ${(err as Error).message}`, v.id)
    }
    done += 1
    await pub.sleep(200) // paced: insights calls count against the app's rate limit
  }
  for (const p of ig) {
    if (stopped || ctx.signal.aborted || noAccess.has('instagram')) break
    ctx.progress({ done, total, current: `#${p.videoId}`, phase: 'Instagram' })
    try {
      const metrics = await readMetrics(
        client,
        `${p.mediaId}/insights`,
        page.token,
        IG_REEL_METRICS,
        learntFor('instagram'),
      )
      save(p.videoId, 'instagram', metrics)
      readSome = true
      delete failures[`${p.videoId}:instagram`]
    } catch (err) {
      if (isAccessError(err)) {
        lost('instagram', err)
        break
      }
      if (stops(err)) break
      failed += 1
      failures[`${p.videoId}:instagram`] = (failures[`${p.videoId}:instagram`] ?? 0) + 1
      ctx.log('warn', `Instagram insights for #${p.videoId}: ${(err as Error).message}`, p.videoId)
    }
    done += 1
    await pub.sleep(200)
  }
  ctx.progress({ done, total })
  pub.settings.set(
    'app.insightsFailures',
    Object.keys(failures).length ? JSON.stringify({ v: 2, posts: failures }) : null,
  )
  pub.settings.set('app.insightsNoAccess', noAccess.size ? JSON.stringify([...noAccess]) : null)
  // Without Facebook's permission nothing can be read: the background sync stops until access is
  // granted again (Analytics says so and offers the login).
  if (noAccess.has('facebook')) pub.settings.set('app.analyticsGranted', null)
  // Numbers came back, so the access is there, however it was granted (also outside the app, which
  // updates the token it already has): the background sync runs again.
  else if (readSome) pub.settings.set('app.analyticsGranted', 'true')
  if (readSome) noteAccepted(pub, 'facebook')
  // Cut short: not "synced", the scheduler tries again after an hour.
  if (stopped) pub.settings.set('app.insightsTriedAt', new Date().toISOString())
  else pub.settings.set('app.lastInsightsSync', capturedAt)
  return { posts: done, failed, noAccess: [...noAccess], stopped }
}
