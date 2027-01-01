import { DateTime } from 'luxon'
import type { AnalyticsView, SocialPlatform } from '@shared/publishing'
import { groupSeries } from '@shared/series'
import { listPosts } from '../core/db/platform-post-repository.js'
import { postMetrics, videos } from '../core/db/schema.js'
import type { Publisher } from './context.js'
import { viewsOf } from './insights.js'
import { instagramMode } from './instagram-direct.js'
import { episodeLabels, seriesMember, seriesSettings } from './series-labels.js'
import { absoluteFbLink } from './views.js'

/*
 * Analytics (PLAN rev 20). Every card covers posts published in the chosen range. Metrics are
 * cumulative snapshots, so each post counts with its latest one, never a sum of snapshots. Best times
 * average views per hour (what happens to land in a busy hour doesn't count twice).
 */

const DAY = 86_400_000
/** Posts with views needed before suggesting posting times. */
export const BEST_TIMES_MIN_POSTS = 6

/** Reach, whichever name Meta used. */
export function reachOf(m: Record<string, number>): number | undefined {
  return m.reach ?? m.post_impressions_unique ?? m.total_video_impressions_unique
}

/** Likes, comments, shares and saves (Instagram's total, or the parts; Facebook's social actions). */
export function interactionsOf(m: Record<string, number>): number | undefined {
  if (m.total_interactions !== undefined) return m.total_interactions
  const parts = [m.likes, m.comments, m.shares, m.saved].filter((x): x is number => x !== undefined)
  if (parts.length) return parts.reduce((a, b) => a + b, 0)
  return m.post_video_social_actions
}

interface Post {
  videoId: number
  platform: SocialPlatform
  publishedAt: string
  filename: string
  label: string | null
  permalink: string | null
  metrics: Record<string, number> | null
}

function postsInRange(pub: Publisher, days: number) {
  const now = pub.now()
  // The range starts at midnight (publishing timezone) of its first day: the same days the bars show.
  const since = DateTime.fromJSDate(now, { zone: pub.config().publishing.timezone })
    .minus({ days: days - 1 })
    .startOf('day')
    .toUTC()
    .toISO()!
  const all = pub.db.select().from(videos).all()
  const ig = listPosts(pub.db, 'instagram')
  const labels = episodeLabels(pub, all)
  const latest = new Map<string, Record<string, number>>()
  for (const m of pub.db.select().from(postMetrics).orderBy(postMetrics.capturedAt).all())
    latest.set(`${m.videoId}:${m.platform}`, m.metrics)
  const byId = new Map(all.map((v) => [v.id, v]))
  const posts: Post[] = []
  for (const v of all)
    if (v.state === 'PUBLISHED' && v.publishedAt && v.publishedAt >= since)
      posts.push({
        videoId: v.id,
        platform: 'facebook',
        publishedAt: v.publishedAt,
        filename: v.filename,
        label: labels.get(v.id) ?? null,
        permalink: v.fbPermalink ? absoluteFbLink(v.fbPermalink) : null,
        metrics: latest.get(`${v.id}:facebook`) ?? null,
      })
  for (const p of ig) {
    const v = byId.get(p.videoId)
    if (v && p.state === 'PUBLISHED' && p.publishedAt && p.publishedAt >= since)
      posts.push({
        videoId: v.id,
        platform: 'instagram',
        publishedAt: p.publishedAt,
        filename: v.filename,
        label: labels.get(v.id) ?? null,
        permalink: p.permalink,
        metrics: latest.get(`${v.id}:instagram`) ?? null,
      })
  }
  return { all, ig, posts, since, now, latestCount: latest.size }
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

const sum = (xs: Array<number | undefined>) => {
  const n = xs.filter((x): x is number => x !== undefined)
  return n.length ? n.reduce((a, b) => a + b, 0) : null
}

export function analytics(pub: Publisher, days: number): AnalyticsView {
  const config = pub.config()
  const tz = config.publishing.timezone
  const { all, ig, posts, since, now } = postsInRange(pub, days)
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz })
  const views = (p: Post) => (p.metrics ? viewsOf(p.metrics) : undefined)

  const dayKeys: string[] = []
  for (let i = days - 1; i >= 0; i--) dayKeys.push(dayOf(new Date(now.getTime() - i * DAY).toISOString()))
  const byDay = new Map(dayKeys.map((d) => [d, { day: d, facebook: 0, instagram: 0 }]))
  for (const p of posts) {
    const d = byDay.get(dayOf(p.publishedAt))
    if (d) d[p.platform] += 1
  }

  // When posts went out (weekday × hour in the publishing timezone), and their average views.
  const slotOf = (iso: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso))
    const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(
      parts.find((p) => p.type === 'weekday')?.value ?? '',
    )
    return { wd, hour: Number(parts.find((p) => p.type === 'hour')?.value ?? 0) }
  }
  const withViews = posts.filter((p) => views(p) !== undefined)
  const heatmapKind = withViews.length ? 'views' : 'posts'
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ n: 0, views: 0 })))
  for (const p of heatmapKind === 'views' ? withViews : posts) {
    const { wd, hour } = slotOf(p.publishedAt)
    const cell = cells[wd]?.[hour]
    if (!cell) continue
    cell.n += 1
    cell.views += views(p) ?? 0
  }
  const heatmap = cells.map((row) =>
    row.map((c) => (heatmapKind === 'views' ? (c.n ? Math.round(c.views / c.n) : 0) : c.n)),
  )
  const heatmapPosts = cells.map((row) => row.map((c) => c.n))

  // Best hours of the day: average views per hour, from hours with at least two posts.
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, posts: 0, views: 0 }))
  for (const p of withViews) {
    const h = hours[slotOf(p.publishedAt).hour]!
    h.posts += 1
    h.views += views(p) ?? 0
  }
  const ranked = hours
    .filter((h) => h.posts >= 2)
    .map((h) => ({ hour: h.hour, posts: h.posts, avgViews: Math.round(h.views / h.posts) }))
    .sort((a, b) => b.avgViews - a.avgViews)
  const suggestion =
    withViews.length >= BEST_TIMES_MIN_POSTS && ranked.length >= 2
      ? ranked
          .slice(0, 3)
          .map((h) => h.hour)
          .sort((a, b) => a - b)
          .map((h) => `${String(h).padStart(2, '0')}:00`)
      : null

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
  const byVideo = new Map(all.map((v) => [v.id, v]))
  const formats = new Map<string, { label: string; posts: number; views: number; withViews: number }>()
  for (const p of posts) {
    const v = byVideo.get(p.videoId)
    if (!v) continue
    const kind =
      p.platform === 'instagram'
        ? 'Instagram Reel'
        : v.publishTarget === 'REEL'
          ? 'Facebook Reel'
          : 'Page video'
    const label = `${kind} · ${bucket(v.durationS)}`
    const f = formats.get(label) ?? { label, posts: 0, views: 0, withViews: 0 }
    f.posts += 1
    const n = views(p)
    if (n !== undefined) {
      f.views += n
      f.withViews += 1
    }
    formats.set(label, f)
  }

  const failures = new Map<string, number>()
  for (const v of all.filter((x) => x.state === 'FAILED' && x.updatedAt >= since))
    failures.set(reasonOf(v.lastError), (failures.get(reasonOf(v.lastError)) ?? 0) + 1)
  for (const p of ig.filter((x) => x.state === 'FAILED' && x.updatedAt >= since))
    failures.set(reasonOf(p.lastError), (failures.get(reasonOf(p.lastError)) ?? 0) + 1)

  const uploads = new Map(dayKeys.map((d) => [d, 0]))
  for (const v of all)
    if (v.finishSentAt && v.finishSentAt >= since) {
      const d = dayOf(v.finishSentAt)
      if (uploads.has(d)) uploads.set(d, (uploads.get(d) ?? 0) + 1)
    }

  const toLive = posts
    .filter((p) => p.platform === 'facebook')
    .map((p) => byVideo.get(p.videoId)!)
    .filter((v) => v.sourceRun && v.publishedAt)
    .map((v) => (Date.parse(v.publishedAt ?? '') - Date.parse(v.createdAt)) / 60_000)
    .filter((m) => m >= 0)

  const topPosts = withViews
    .map((p) => ({
      videoId: p.videoId,
      filename: p.filename,
      label: p.label,
      platform: p.platform,
      views: views(p) ?? 0,
      reach: p.metrics ? (reachOf(p.metrics) ?? null) : null,
      interactions: p.metrics ? (interactionsOf(p.metrics) ?? null) : null,
      permalink: p.permalink,
    }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 10)

  // Series: episodes, what went out in the range, and its views.
  const groups = groupSeries(all.map(seriesMember)).series
  const series = groups
    .map((s) => {
      const ids = new Set(s.members.map((m) => m.id))
      const mine = posts.filter((p) => ids.has(p.videoId))
      const v = mine.map(views)
      const total = sum(v)
      const counted = v.filter((x) => x !== undefined).length
      return {
        key: s.key,
        name: seriesSettings(pub, s.key).name?.trim() || s.name,
        episodes: s.members.length,
        facebook: mine.filter((p) => p.platform === 'facebook').length,
        instagram: mine.filter((p) => p.platform === 'instagram').length,
        views: total,
        avgViews: total !== null && counted ? Math.round(total / counted) : null,
      }
    })
    .filter((s) => s.facebook + s.instagram > 0)
    .sort(
      (a, b) => (b.views ?? -1) - (a.views ?? -1) || b.facebook + b.instagram - (a.facebook + a.instagram),
    )

  const granted = pub.settings.get('app.analyticsGranted') === 'true'
  const lastSync = pub.settings.get('app.lastInsightsSync') ?? null
  let accessMissing: AnalyticsView['accessMissing'] = []
  try {
    accessMissing = JSON.parse(pub.settings.get('app.insightsNoAccess') ?? '[]') as typeof accessMissing
  } catch {
    accessMissing = []
  }
  const insights: AnalyticsView['insights'] = !granted
    ? 'not-granted'
    : !lastSync
      ? 'never-synced'
      : withViews.length
        ? 'ok'
        : 'no-data'

  return {
    days,
    posted: {
      facebook: posts.filter((p) => p.platform === 'facebook').length,
      instagram: posts.filter((p) => p.platform === 'instagram').length,
    },
    totals: {
      views: sum(posts.map(views)),
      reach: sum(posts.map((p) => (p.metrics ? reachOf(p.metrics) : undefined))),
      interactions: sum(posts.map((p) => (p.metrics ? interactionsOf(p.metrics) : undefined))),
      withNumbers: withViews.length,
    },
    byDay: [...byDay.values()],
    heatmap,
    heatmapPosts,
    heatmapKind,
    bestTimes: { hours: ranked.sort((a, b) => a.hour - b.hour), suggestion, needed: BEST_TIMES_MIN_POSTS },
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
    topPosts,
    series,
    insights,
    accessMissing,
    instagramInsights: instagramMode(pub) !== 'direct',
    insightsAvailable: withViews.length > 0,
    lastInsightsSync: lastSync,
  }
}

/** Excel reads the file as UTF-8 (Hindi episode names) only with a byte-order mark. */
const BOM = '\ufeff'

const csvCell = (v: string | number | null) => {
  let s = v === null ? '' : String(v)
  // Text a spreadsheet would run as a formula (a file named "=…") stays text.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** One row per post published in the range, with its latest numbers. */
export function analyticsCsv(pub: Publisher, days: number): { csv: string; rows: number } {
  const tz = pub.config().publishing.timezone
  const { posts } = postsInRange(pub, days)
  const local = (iso: string) =>
    new Intl.DateTimeFormat('sv-SE', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  const rows = posts
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
    .map((p) => [
      local(p.publishedAt),
      p.platform === 'facebook' ? 'Facebook' : 'Instagram',
      p.label ?? '',
      p.filename,
      p.metrics ? (viewsOf(p.metrics) ?? null) : null,
      p.metrics ? (reachOf(p.metrics) ?? null) : null,
      p.metrics ? (interactionsOf(p.metrics) ?? null) : null,
      p.permalink,
    ])
  const head = ['Published', 'Platform', 'Episode', 'File', 'Views', 'Reach', 'Interactions', 'Link']
  return {
    csv: `${BOM}${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`,
    rows: rows.length,
  }
}
