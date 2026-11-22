import { DateTime } from 'luxon'
import type { PublishingResults } from '@shared/publishing'
import { runInTransaction } from '../core/db/client.js'
import { listPosts, updatePostIfVersion } from '../core/db/platform-post-repository.js'
import { videos } from '../core/db/schema.js'
import { updateVideoIfVersion } from '../core/db/video-repository.js'
import { MIN_SCHEDULE_LEAD_MS } from '../core/scheduling/windows.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import { IG_EDITABLE } from './operations.js'
import { episodeLabels } from './series-labels.js'
import { overdueFacebook, overdueInstagram } from './views.js'

/*
 * Catch-up "push the rest back": the missed posts take their places again and everything planned after
 * them on that platform moves by the same whole number of days, so episode order and spacing stay as
 * they were. Days are counted in the publishing timezone (same clock time).
 */

interface Move {
  videoId: number
  /** The row that holds the time: the video (Facebook) or its Instagram post. */
  rowId: number
  from: string
  /** Optimistic-concurrency version of the row that holds the time. */
  version: number
  /** Facebook: also clears a held state, as other catch-up choices do. */
  overdue: boolean
  /** Facebook: a half-done upload, which keeps its state (the next run resumes it). */
  uploading?: boolean
}

/** The fewest whole days that put `earliest` at least `leadMs` after now. */
export function daysToPushBack(earliest: string, now: Date, zone: string, leadMs: number): number {
  const start = DateTime.fromISO(earliest, { zone })
  const target = now.getTime() + leadMs
  let days = 1
  while (start.plus({ days }).toMillis() < target && days < 3650) days++
  return days
}

const later = (iso: string, days: number, zone: string) =>
  DateTime.fromISO(iso, { zone }).plus({ days }).toUTC().toISO()!

export function pushBack(
  pub: Publisher,
  platform: 'facebook' | 'instagram',
  ids: readonly number[],
  apply: boolean,
): PublishingResults['catchUp'] {
  const wanted = new Set(ids)
  const zone = pub.config().publishing.timezone
  const all = pub.db.select().from(videos).all()
  const labels = episodeLabels(pub, all)
  const name = new Map(all.map((v) => [v.id, labels.get(v.id) ?? v.filename]))

  let overdue: Move[]
  let candidates: Move[]
  let kept = 0
  if (platform === 'instagram') {
    overdue = overdueInstagram(pub)
      .filter((p) => wanted.has(p.videoId))
      .map((p) => ({
        videoId: p.videoId,
        rowId: p.id,
        from: p.scheduledAt!,
        version: p.version,
        overdue: true,
      }))
    candidates = listPosts(pub.db, 'instagram')
      .filter((p) => p.action === 'SCHEDULE' && p.scheduledAt && IG_EDITABLE.includes(p.state))
      .filter((p) => p.state !== 'FAILED' && p.state !== 'SKIPPED')
      .map((p) => ({
        videoId: p.videoId,
        rowId: p.id,
        from: p.scheduledAt!,
        version: p.version,
        overdue: false,
      }))
  } else {
    overdue = overdueFacebook(pub)
      .filter((v) => wanted.has(v.id))
      .map((v) => ({
        videoId: v.id,
        rowId: v.id,
        from: v.scheduledAt!,
        version: v.version,
        overdue: true,
        uploading: v.state === 'UPLOADING',
      }))
    candidates = all
      .filter((v) => v.action === 'SCHEDULE' && v.scheduledAt && (v.state === 'READY' || v.state === 'HELD'))
      .map((v) => ({ videoId: v.id, rowId: v.id, from: v.scheduledAt!, version: v.version, overdue: false }))
  }
  if (!overdue.length) return { changes: [], applied: false, pushBack: { days: 0, later: 0, kept: 0 } }

  const earliest = overdue.map((m) => m.from).sort()[0]!
  const isOverdue = new Set(overdue.map((m) => m.videoId))
  const rest = candidates.filter((m) => !isOverdue.has(m.videoId) && m.from >= earliest)
  // Facebook posts already handed to Facebook keep their times (Facebook holds them).
  if (platform === 'facebook')
    kept = all.filter(
      (v) => v.state === 'SCHEDULED' && v.scheduledAt && v.scheduledAt >= earliest && !isOverdue.has(v.id),
    ).length
  const days = daysToPushBack(earliest, pub.now(), zone, MIN_SCHEDULE_LEAD_MS)
  const moves = [...overdue, ...rest].sort((a, b) => a.from.localeCompare(b.from))
  const changes = moves.map((m) => ({
    videoId: m.videoId,
    at: later(m.from, days, zone),
    from: m.from,
    label: name.get(m.videoId) ?? `#${m.videoId}`,
  }))

  if (apply) {
    runInTransaction(pub.db, (tx) => {
      for (const m of moves) {
        const at = later(m.from, days, zone)
        const ok =
          platform === 'instagram'
            ? updatePostIfVersion(tx, m.rowId, m.version, { scheduledAt: at })
            : updateVideoIfVersion(
                tx,
                m.rowId,
                m.version,
                m.overdue
                  ? {
                      scheduledAt: at,
                      ...(m.uploading ? {} : { state: 'READY' as const }),
                      nextAttemptAt: null,
                    }
                  : { scheduledAt: at },
              )
        if (!ok)
          throw new UserError(
            `${name.get(m.videoId) ?? `#${m.videoId}`} changed meanwhile; nothing was moved. Try again.`,
          )
      }
    })
    pub.audit(
      'you',
      'catch-up',
      `${overdue.length} overdue ${platform === 'facebook' ? 'Facebook' : 'Instagram'} post(s) and ${rest.length} later one(s) pushed back ${days} day(s)`,
      { platform },
    )
    pub.videosChanged(moves.map((m) => m.videoId))
  }
  return { changes, applied: apply, pushBack: { days, later: rest.length, kept } }
}

/** Names each change after its episode ("Kismat · Ep 7") or file, for the preview. */
export function labelChanges(pub: Publisher, r: PublishingResults['catchUp']): PublishingResults['catchUp'] {
  if (r.changes.every((c) => c.label)) return r
  const all = pub.db.select().from(videos).all()
  const labels = episodeLabels(pub, all)
  const files = new Map(all.map((v) => [v.id, v.filename]))
  return {
    ...r,
    changes: r.changes.map((c) => ({
      ...c,
      label: c.label ?? labels.get(c.videoId) ?? files.get(c.videoId) ?? `#${c.videoId}`,
    })),
  }
}
