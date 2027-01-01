import { and, isNotNull, ne } from 'drizzle-orm'
import { buildDescription } from '../content/description.js'
import type { Db } from '../db/client.js'
import { videos, type Video } from '../db/schema.js'
import { classifyError, isNoAccess } from '../facebook/errors.js'
import type { GraphClient } from '../facebook/graph-client.js'
import { listPageVideos, type PageVideo } from '../facebook/video-api.js'

const HOUR = 3_600_000
const DURATION_TOLERANCE_S = 1.5

const text = (s: string | null | undefined) => (s ?? '').replace(/\r\n?/g, '\n').trim()
const descriptionOf = (v: Video) => text(buildDescription(v.caption, v.hashtags))

/** When the post went out or was uploaded: Meta's created time is near one of them. */
function timesOf(v: Video): number[] {
  return [v.action === 'SCHEDULE' ? v.scheduledAt : null, v.finishSentAt].flatMap((t) =>
    t ? [Date.parse(t)] : [],
  )
}

/** The exact caption, close to its time, and the same length. */
function fits(v: Video, c: PageVideo): boolean {
  const want = descriptionOf(v)
  if (!want || text(c.description) !== want || c.published === false || c.created_time === undefined)
    return false
  const made = c.created_time * 1000
  if (!timesOf(v).some((t) => Math.abs(made - t) <= HOUR)) return false
  return (
    c.length === undefined || v.durationS === null || Math.abs(c.length - v.durationS) <= DURATION_TOLERANCE_S
  )
}

/**
 * Looks on the Page (read-only) for a post whose id Facebook no longer knows. Only one unmistakable
 * match counts: not linked to another video, and no other unsettled video fits it as well. Throws when
 * the Page couldn't be read for now, so "not found" always means it was looked for.
 */
export async function findLostPost(
  deps: { db: Db; client: GraphClient; page: { id: string; token: string } },
  video: Video,
): Promise<PageVideo | null> {
  const times = timesOf(video)
  if (!times.length || !descriptionOf(video)) return null
  const since = new Date(Math.min(...times) - 24 * HOUR)
  const found = new Map<string, PageVideo>()
  for (const edge of ['video_reels', 'videos'] as const) {
    try {
      for (const c of await listPageVideos(deps.client, deps.page.id, deps.page.token, edge, since))
        if (fits(video, c)) found.set(c.id, c)
    } catch (err) {
      // A list that can't be read at all is no reason to check forever; a passing problem is.
      if (classifyError(err) !== 'permanent' && !isNoAccess(err)) throw err
    }
  }
  const others = deps.db
    .select()
    .from(videos)
    .where(and(ne(videos.id, video.id), isNotNull(videos.fbVideoId)))
    .all()
  const linked = new Set(others.map((v) => v.fbVideoId))
  const free = [...found.values()].filter((c) => !linked.has(c.id))
  const match = free.length === 1 ? free[0]! : null
  if (!match || others.some((v) => v.state !== 'PUBLISHED' && fits(v, match))) return null
  return match
}
