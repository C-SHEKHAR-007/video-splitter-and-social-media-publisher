import { and, desc, inArray, lt, notInArray } from 'drizzle-orm'
import { episodeOf, groupSeries } from '@shared/series'
import { jobs, videos } from '../core/db/schema.js'
import type { Publisher } from './context.js'
import { seriesMember, seriesSettings } from './series-labels.js'

/*
 * Jobs housekeeping and readable job lines (PLAN rev 21): old finished jobs are pruned, a job says which
 * episodes it handled, and jobs that only check or copy can be run again (never a publish).
 */

const DAY = 86_400_000

/**
 * Deletes finished jobs older than `keepDays` (their timelines go with them), always keeping the newest
 * `keepNewest`. Running and queued jobs are never touched. Returns how many were deleted.
 */
export function pruneJobs(pub: Publisher, keepDays = 30, keepNewest = 200): number {
  const cutoff = new Date(pub.now().getTime() - keepDays * DAY).toISOString()
  const newest = pub.db
    .select({ id: jobs.id })
    .from(jobs)
    .orderBy(desc(jobs.createdAt))
    .limit(keepNewest)
    .all()
    .map((j) => j.id)
  const r = pub.db
    .delete(jobs)
    .where(
      and(
        lt(jobs.createdAt, cutoff),
        inArray(jobs.status, ['succeeded', 'failed', 'cancelled', 'interrupted']),
        newest.length ? notInArray(jobs.id, newest) : undefined,
      ),
    )
    .run()
  return r.changes
}

/** "3–7, 9" from [3, 4, 5, 6, 7, 9]. */
export function ranges(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!
    while (sorted[i + 1] === sorted[i]! + 1) i++
    out.push(sorted[i] === start ? String(start) : `${start}–${sorted[i]}`)
  }
  return out.join(', ')
}

/** What a job worked on, in words: "Kismat · Ep 3–7, 9" or "4 videos". Null when it doesn't say. */
export function jobAbout(pub: Publisher, params: unknown): string | null {
  const ids = (params as { ids?: unknown } | null)?.ids
  if (!Array.isArray(ids) || !ids.length || !ids.every((x) => typeof x === 'number')) return null
  const rows = pub.db
    .select()
    .from(videos)
    .where(inArray(videos.id, ids as number[]))
    .all()
  if (!rows.length) return null
  const all = pub.db.select().from(videos).all()
  const parts: string[] = []
  let others = 0
  const wanted = new Set(rows.map((r) => r.id))
  for (const s of groupSeries(all.map(seriesMember)).series) {
    const eps = s.members
      .filter((m) => wanted.has(m.id))
      .map((m) => episodeOf(m))
      .filter((e): e is number => e !== null)
    if (!eps.length) continue
    parts.push(`${seriesSettings(pub, s.key).name?.trim() || s.name} · Ep ${ranges(eps)}`)
    for (const m of s.members) if (wanted.has(m.id) && episodeOf(m) !== null) wanted.delete(m.id)
  }
  others = wanted.size
  if (others === rows.length) return rows.length === 1 ? rows[0]!.filename : `${rows.length} videos`
  if (others) parts.push(`${others} more video${others === 1 ? '' : 's'}`)
  return parts.join('; ')
}
