import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './client.js'
import { platformPosts, videos } from './schema.js'

const DAY = 86_400_000
/** Steps kept per video and platform, however old. */
const KEEP_ATTEMPTS = 30
/** How long a re-encoded copy stays after its post went live (made again if ever needed). */
const KEEP_COPY_DAYS = 7

/**
 * Old diagnostics go: upload steps over 90 days (the newest 30 per video stay) and "still processing"
 * notes over 30 days. Limits, duplicates and reconcile never read either; what was posted, failed or
 * edited stays in Activity for good.
 */
export function pruneHistory(db: Db, now: Date): void {
  const before = (days: number) => new Date(now.getTime() - days * DAY).toISOString()
  db.run(sql`DELETE FROM publish_attempts WHERE started_at < ${before(90)} AND id IN (
    SELECT id FROM (
      SELECT id, row_number() OVER (PARTITION BY video_id, platform ORDER BY id DESC) AS n FROM publish_attempts
    ) WHERE n > ${KEEP_ATTEMPTS})`)
  db.run(
    sql`DELETE FROM audit_events WHERE at < ${before(30)} AND action IN ('processing', 'uploading', 'unknown')`,
  )
}

/** Deletes the re-encoded Instagram copies of posts that went live a week ago. Returns how many. */
export function pruneNormalized(db: Db, dir: string, now: Date): number {
  const cutoff = new Date(now.getTime() - KEEP_COPY_DAYS * DAY).toISOString()
  const rows = db
    .select({ hash: videos.fileHash, used: videos.normalizedPath, at: platformPosts.publishedAt })
    .from(platformPosts)
    .innerJoin(videos, eq(videos.id, platformPosts.videoId))
    .where(eq(platformPosts.state, 'PUBLISHED'))
    .all()
  let removed = 0
  for (const r of rows) {
    if (!r.at || r.at > cutoff) continue
    const file = join(dir, `${r.hash.slice(0, 16)}.instagram.mp4`)
    if (r.used === file || !existsSync(file)) continue
    rmSync(file, { force: true })
    removed += 1
  }
  return removed
}
