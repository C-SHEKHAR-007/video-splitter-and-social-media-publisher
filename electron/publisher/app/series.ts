import { DateTime } from 'luxon'
import type {
  SeriesDetail,
  SeriesIssue,
  SeriesPlatformCounts,
  SeriesSchedulePlan,
  SeriesSummary,
  ShiftPlan,
  VideoPatch,
} from '@shared/publishing'
import { compareEpisodes, episodeOf, groupSeries, type SeriesMember } from '@shared/series'
import { setAppState } from '../core/db/app-state.js'
import { listPosts } from '../core/db/platform-post-repository.js'
import { videos, type PlatformPost, type Video } from '../core/db/schema.js'
import { isSubmitted } from '../core/domain/transitions.js'
import { instagramBlockers } from '../core/media/instagram-spec.js'
import { MAX_NATIVE_SCHEDULE_MS, MIN_SCHEDULE_LEAD_MS } from '../core/scheduling/windows.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import { instagramMaxSeconds, instagramMode } from './instagram-direct.js'
import { getVideoRow, IG_EDITABLE, normaliseTags, patchVideo } from './operations.js'
import { seriesMember, seriesSettings } from './series-labels.js'
import { overdueIds, toSummary, type OverdueIds } from './views.js'

/*
 * Series: the parts of one story, grouped from the library (shared/series.ts), with what each
 * platform has of them, the problems worth knowing (gaps, order, captions), and two tools that keep
 * the episode order: a schedule ("one a day at 20:00 from the 22nd") and a shift ("everything a day
 * later"). Changes go through patchVideo, so the usual rules apply per video.
 */

interface Member extends SeriesMember {
  video: Video
  ig: PlatformPost | undefined
  /** Its time passed on that platform and it isn't live. */
  missed: { facebook: boolean; instagram: boolean }
}

/** Slots closer than this aren't offered (Meta wants 10 min; a little more is kinder). */
const LEAD_MS = MIN_SCHEDULE_LEAD_MS + 5 * 60_000

function members(pub: Publisher, overdue: OverdueIds = overdueIds(pub)): Member[] {
  const ig = new Map(listPosts(pub.db, 'instagram').map((p) => [p.videoId, p]))
  return pub.db
    .select()
    .from(videos)
    .all()
    .map((v) => ({
      ...seriesMember(v),
      video: v,
      ig: ig.get(v.id),
      missed: { facebook: overdue.facebook.has(v.id), instagram: overdue.instagram.has(v.id) },
    }))
}

const settingsOf = seriesSettings

function findSeries(pub: Publisher, key: string, overdue?: OverdueIds) {
  const s = groupSeries(members(pub, overdue)).series.find((x) => x.key === key)
  if (!s) throw new UserError('That series is no longer in the library.')
  return s
}

const fbPlanned = (v: Video) => v.action === 'SCHEDULE' || v.action === 'POST_NOW'
const igPlanned = (p: PlatformPost | undefined) => p?.action === 'SCHEDULE' || p?.action === 'POST_NOW'

function facebookCounts(list: Member[]): SeriesPlatformCounts {
  const c = { published: 0, scheduled: 0, missed: 0, unplanned: 0, failed: 0, skipped: 0 }
  for (const { video: v, missed } of list) {
    if (v.state === 'PUBLISHED') c.published++
    else if (missed.facebook) c.missed++
    else if (v.state === 'FAILED') c.failed++
    else if (v.state === 'SKIPPED' || v.action === 'SKIP') c.skipped++
    else if (isSubmitted(v.state) || fbPlanned(v)) c.scheduled++
    else c.unplanned++
  }
  return c
}

function instagramCounts(list: Member[]): SeriesPlatformCounts {
  const c = { published: 0, scheduled: 0, missed: 0, unplanned: 0, failed: 0, skipped: 0 }
  for (const { ig, missed } of list) {
    if (ig?.state === 'PUBLISHED') c.published++
    else if (missed.instagram) c.missed++
    else if (ig?.state === 'FAILED') c.failed++
    else if (ig?.state === 'SKIPPED' || ig?.action === 'SKIP') c.skipped++
    else if (ig && (igPlanned(ig) || ['UPLOADING', 'UPLOADED', 'PUBLISHING'].includes(ig.state)))
      c.scheduled++
    else c.unplanned++
  }
  return c
}

const ep = (m: Member) => {
  const n = episodeOf(m)
  return n === null ? m.filename : `Ep ${n}`
}

function issuesOf(list: Member[], instagram: boolean): SeriesIssue[] {
  const out: SeriesIssue[] = []
  const pending = list.filter((m) => m.video.state !== 'PUBLISHED')

  const missed = list.filter((m) => m.missed.facebook || (instagram && m.missed.instagram))
  if (missed.length)
    out.push({
      kind: 'missed',
      text: `${missed.map(ep).slice(0, 3).join(', ')}${missed.length > 3 ? ` and ${missed.length - 3} more` : ''} missed ${
        missed.length === 1 ? 'its' : 'their'
      } time: decide on Home`,
      videoIds: missed.map((m) => m.id),
    })

  // A gap: an episode with no time while a later one is planned (it would be missed or go out of order).
  const lastPlanned = list.map((m) => fbPlanned(m.video) || isSubmitted(m.video.state)).lastIndexOf(true)
  const gaps = list
    .slice(0, Math.max(lastPlanned, 0))
    .filter((m) => !fbPlanned(m.video) && !isSubmitted(m.video.state) && m.video.action !== 'SKIP')
  if (gaps.length)
    out.push({
      kind: 'gap',
      text: `${gaps.map(ep).slice(0, 3).join(', ')}${gaps.length > 3 ? ` and ${gaps.length - 3} more` : ''} ${
        gaps.length === 1 ? 'has' : 'have'
      } no Facebook time, but later episodes do`,
      videoIds: gaps.map((m) => m.id),
    })

  // Out of order: an episode going out after the next one.
  const timed = list.filter((m) => m.video.action === 'SCHEDULE' && m.video.scheduledAt)
  const late = timed.filter(
    (m, i) => i > 0 && (m.video.scheduledAt ?? '') < (timed[i - 1]!.video.scheduledAt ?? ''),
  )
  if (late.length)
    out.push({
      kind: 'order',
      text: `${late.map(ep).slice(0, 3).join(', ')} ${late.length === 1 ? 'goes' : 'go'} out on Facebook before the episode${
        late.length === 1 ? '' : 's'
      } before ${late.length === 1 ? 'it' : 'them'}`,
      videoIds: late.map((m) => m.id),
    })

  const failed = list.filter((m) => m.video.state === 'FAILED' || (instagram && m.ig?.state === 'FAILED'))
  if (failed.length)
    out.push({
      kind: 'failed',
      text: `${failed.map(ep).slice(0, 3).join(', ')} failed${failed.length > 3 ? ` (and ${failed.length - 3} more)` : ''}`,
      videoIds: failed.map((m) => m.id),
    })

  const noCaption = pending.filter((m) => !m.video.caption?.trim())
  if (noCaption.length)
    out.push({
      kind: 'no-caption',
      text: `${noCaption.length} episode${noCaption.length === 1 ? ' has' : 's have'} no caption`,
      videoIds: noCaption.map((m) => m.id),
    })

  // Many still-to-post episodes with one identical caption: numbering was probably forgotten.
  const byCaption = new Map<string, Member[]>()
  for (const m of pending) {
    const c = m.video.caption?.trim()
    if (c) byCaption.set(c, [...(byCaption.get(c) ?? []), m])
  }
  const same = [...byCaption.values()].filter((g) => g.length >= 3).flat()
  if (same.length)
    out.push({
      kind: 'same-caption',
      text: `${same.length} episodes share the same caption: give each its number (Caption all)`,
      videoIds: same.map((m) => m.id),
    })

  const noNumber = list.filter((m) => episodeOf(m) === null)
  if (noNumber.length)
    out.push({
      kind: 'no-number',
      text: `${noNumber.length} file name${noNumber.length === 1 ? ' has' : 's have'} no episode number: ordered by name`,
      videoIds: noNumber.map((m) => m.id),
    })
  return out
}

function summarize(pub: Publisher, s: { key: string; name: string; members: Member[] }): SeriesSummary {
  const settings = settingsOf(pub, s.key)
  const instagram = instagramMode(pub) !== null
  const now = pub.now().getTime()
  let next: SeriesSummary['next'] = null
  let lastAt: string | null = null
  const consider = (m: Member, at: string | null | undefined, platform: 'facebook' | 'instagram') => {
    if (!at) return
    if (!lastAt || at > lastAt) lastAt = at
    if (Date.parse(at) >= now && (!next || at < next.at))
      next = { videoId: m.id, episode: episodeOf(m), at, platform }
  }
  for (const m of s.members) {
    if (m.video.state !== 'PUBLISHED' && m.video.action !== 'SKIP')
      consider(m, m.video.scheduledAt, 'facebook')
    if (m.ig && m.ig.state !== 'PUBLISHED' && m.ig.action !== 'SKIP')
      consider(m, m.ig.scheduledAt, 'instagram')
  }
  return {
    key: s.key,
    name: settings.name?.trim() || s.name,
    episodes: s.members.length,
    numbered: s.members.filter((m) => episodeOf(m) !== null).length,
    facebook: facebookCounts(s.members),
    instagram: instagram ? instagramCounts(s.members) : null,
    next,
    lastAt,
    issues: issuesOf(s.members, instagram),
    caption: settings.caption?.trim() || null,
    hashtags: settings.hashtags ?? [],
  }
}

export function listSeries(pub: Publisher): SeriesSummary[] {
  return groupSeries(members(pub)).series.map((s) => summarize(pub, s))
}

export function seriesDetail(pub: Publisher, key: string): SeriesDetail {
  const overdue = overdueIds(pub)
  const s = findSeries(pub, key, overdue)
  return {
    series: summarize(pub, s),
    episodes: s.members.map((m) => ({ episode: episodeOf(m), video: toSummary(m.video, m.ig, overdue) })),
  }
}

export function saveSeries(
  pub: Publisher,
  p: { key: string; name?: string | null; caption?: string | null; hashtags?: string[] },
): SeriesSummary {
  const s = findSeries(pub, p.key)
  const next = { ...settingsOf(pub, p.key) }
  if (p.name !== undefined) next.name = p.name?.trim() || undefined
  if (p.caption !== undefined) next.caption = p.caption?.trim() || undefined
  if (p.hashtags !== undefined) next.hashtags = normaliseTags(p.hashtags)
  setAppState(pub.db, `series:${p.key}`, JSON.stringify(next))
  return summarize(pub, s)
}

/** Slot times from a start date, at these times of day, every N days, in the configured timezone. */
export function* slotTimes(opts: {
  startDate: string
  times: readonly string[]
  everyDays: number
  timezone: string
  after: number
}): Generator<Date> {
  const sorted = [...new Set(opts.times)].sort()
  const day0 = DateTime.fromISO(opts.startDate, { zone: opts.timezone }).startOf('day')
  if (!day0.isValid) throw new UserError('Pick a start date.')
  for (let d = 0; d < 3660; d += opts.everyDays) {
    for (const t of sorted) {
      const [h, m] = t.split(':').map(Number)
      const at = day0.plus({ days: d }).set({ hour: h, minute: m, second: 0, millisecond: 0 })
      if (at.toMillis() > opts.after) yield at.toJSDate()
    }
  }
}

export function seriesSchedule(
  pub: Publisher,
  p: {
    key: string
    startDate: string
    times: string[]
    everyDays: number
    mode: 'after-last' | 'replan'
    fromEpisode?: number
    facebook: boolean
    instagram: boolean
    instagramOffsetMinutes: number
    apply: boolean
  },
): SeriesSchedulePlan {
  const s = findSeries(pub, p.key)
  const now = pub.now().getTime()
  const igOn = p.instagram && instagramMode(pub) !== null
  const igMax = instagramMaxSeconds(pub)
  const skipped: SeriesSchedulePlan['skipped'] = []
  const list = s.members.filter(
    (m) => p.fromEpisode === undefined || (episodeOf(m) ?? Infinity) >= p.fromEpisode,
  )

  const fbWants = (m: Member) =>
    p.facebook &&
    !isSubmitted(m.video.state) &&
    m.video.state !== 'PUBLISHED' &&
    m.video.action !== 'SKIP' &&
    (p.mode === 'replan' || !fbPlanned(m.video))
  const igWants = (m: Member) => {
    if (!igOn || m.ig?.action === 'SKIP') return false
    if (m.ig && !IG_EDITABLE.includes(m.ig.state)) return false
    if (p.mode === 'after-last' && igPlanned(m.ig)) return false
    return true
  }

  // Times that stay (episodes not being planned now, in the whole series) set the floor: new times
  // come after the latest of them, so the episode order holds. Each platform has its own order: times on
  // one that isn't being planned don't hold the other back.
  const planning = new Set(list.map((m) => m.id))
  let floor = now + LEAD_MS
  for (const m of s.members) {
    const keepsFb = !planning.has(m.id) || !fbWants(m)
    const keepsIg = !planning.has(m.id) || !igWants(m)
    if (
      p.facebook &&
      keepsFb &&
      m.video.scheduledAt &&
      m.video.action === 'SCHEDULE' &&
      m.video.state !== 'PUBLISHED'
    )
      floor = Math.max(floor, Date.parse(m.video.scheduledAt))
    if (igOn && keepsIg && m.ig?.scheduledAt && m.ig.action === 'SCHEDULE' && m.ig.state !== 'PUBLISHED')
      floor = Math.max(floor, Date.parse(m.ig.scheduledAt) - p.instagramOffsetMinutes * 60_000)
  }
  const slots = slotTimes({
    startDate: p.startDate,
    times: p.times,
    everyDays: p.everyDays,
    timezone: pub.config().publishing.timezone,
    after: floor,
  })

  const rows: SeriesSchedulePlan['rows'] = []
  for (const m of [...list].sort(compareEpisodes)) {
    const fb = fbWants(m)
    let ig = igWants(m)
    if (ig && m.video.mediaInfo) {
      const blockers = instagramBlockers(m.video.mediaInfo, m.video.fileSize, igMax)
      if (blockers.length) {
        skipped.push({ videoId: m.id, filename: m.filename, reason: `Instagram: ${blockers.join('; ')}` })
        ig = false
      }
    }
    if (!fb && !ig) continue
    const slot = slots.next()
    if (slot.done) {
      skipped.push({ videoId: m.id, filename: m.filename, reason: 'no time left in range' })
      continue
    }
    const at = slot.value
    const igAt = new Date(at.getTime() + p.instagramOffsetMinutes * 60_000)
    if (ig && igAt.getTime() < now + MIN_SCHEDULE_LEAD_MS) ig = false
    if (!fb && !ig) continue
    rows.push({
      videoId: m.id,
      episode: episodeOf(m),
      filename: m.filename,
      facebookAt: fb ? at.toISOString() : null,
      instagramAt: ig ? igAt.toISOString() : null,
    })
  }

  const beyondWindow = rows.filter((r) => {
    const v = s.members.find((m) => m.id === r.videoId)!.video
    return r.facebookAt !== null && Date.parse(r.facebookAt) > now + MAX_NATIVE_SCHEDULE_MS[v.publishTarget]
  }).length

  if (p.apply && rows.length) {
    for (const r of rows) {
      // Facebook and Instagram separately: one refusing doesn't stop the other.
      const steps: Array<[string, VideoPatch]> = []
      if (r.facebookAt) steps.push(['Facebook', { action: 'SCHEDULE', scheduledAt: r.facebookAt }])
      if (r.instagramAt)
        steps.push(['Instagram', { instagram: { action: 'SCHEDULE', scheduledAt: r.instagramAt } }])
      for (const [platform, patch] of steps) {
        try {
          const v = getVideoRow(pub, r.videoId)
          patchVideo(pub, v, patch, v.version)
        } catch (err) {
          skipped.push({
            videoId: r.videoId,
            filename: r.filename,
            reason: `${platform}: ${(err as Error).message}`,
          })
        }
      }
    }
    pub.audit('you', 'series-schedule', `Scheduled ${rows.length} episode(s) of ${summarize(pub, s).name}`)
    pub.videosChanged(rows.map((r) => r.videoId))
  }
  return { rows, skipped, beyondWindow, applied: p.apply }
}

export function shiftTimes(
  pub: Publisher,
  p: { ids: number[]; minutes: number; facebook: boolean; instagram: boolean; apply: boolean },
): ShiftPlan {
  const now = pub.now().getTime()
  const ms = p.minutes * 60_000
  const ig = new Map(listPosts(pub.db, 'instagram').map((x) => [x.videoId, x]))
  const rows: ShiftPlan['rows'] = []
  const skipped: ShiftPlan['skipped'] = []
  const moved = (at: string) => new Date(Date.parse(at) + ms).toISOString()
  const wanted = new Set(p.ids)
  const vids = pub.db
    .select()
    .from(videos)
    .all()
    .filter((v) => wanted.has(v.id))
  for (const v of vids) {
    const post = ig.get(v.id)
    const fb =
      p.facebook && !isSubmitted(v.state) && v.action === 'SCHEDULE' && v.scheduledAt
        ? { from: v.scheduledAt, to: moved(v.scheduledAt) }
        : null
    const igMove =
      p.instagram &&
      post &&
      IG_EDITABLE.includes(post.state) &&
      post.action === 'SCHEDULE' &&
      post.scheduledAt
        ? { from: post.scheduledAt, to: moved(post.scheduledAt) }
        : null
    const tooSoon = [fb, igMove].some((x) => x && Date.parse(x.to) < now + MIN_SCHEDULE_LEAD_MS)
    if (tooSoon) {
      skipped.push({
        videoId: v.id,
        filename: v.filename,
        reason: 'would be in the past (or within 10 minutes)',
      })
      continue
    }
    if (!fb && !igMove) {
      skipped.push({
        videoId: v.id,
        filename: v.filename,
        reason: 'no time to move (sent already, or not scheduled)',
      })
      continue
    }
    rows.push({ videoId: v.id, filename: v.filename, facebook: fb, instagram: igMove })
  }
  if (p.apply && rows.length) {
    for (const r of rows) {
      const steps: Array<[string, VideoPatch]> = []
      if (r.facebook) steps.push(['Facebook', { scheduledAt: r.facebook.to }])
      if (r.instagram)
        steps.push(['Instagram', { instagram: { action: 'SCHEDULE', scheduledAt: r.instagram.to } }])
      for (const [platform, patch] of steps) {
        try {
          const v = getVideoRow(pub, r.videoId)
          patchVideo(pub, v, patch, v.version)
        } catch (err) {
          skipped.push({
            videoId: r.videoId,
            filename: r.filename,
            reason: `${platform}: ${(err as Error).message}`,
          })
        }
      }
    }
    const sign = p.minutes > 0 ? 'later' : 'earlier'
    pub.audit('you', 'shift', `Moved ${rows.length} post(s) ${Math.abs(p.minutes)} min ${sign}`)
    pub.videosChanged(rows.map((r) => r.videoId))
  }
  return { rows, skipped, applied: p.apply }
}
