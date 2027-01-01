import type { Db } from '../db/client.js'
import { listPosts, updatePost } from '../db/platform-post-repository.js'
import type { PlatformPost } from '../db/schema.js'
import { isLostPost } from '../domain/states.js'

/** What a clean new try starts from: no old upload, no old error, no wait, no lease. */
export const POST_RESET = {
  containerId: null,
  containerCreatedAt: null,
  uploadPath: null,
  missingSince: null,
  retryCount: 0,
  nextAttemptAt: null,
  lastError: null,
  lastErrorCode: null,
  lockedBy: null,
  lockExpiresAt: null,
} as const

/**
 * Failed Instagram posts (of these videos, or all) → READY. Posts Instagram may already have published
 * are left out unless `confirmLost` (the person was warned and agreed). Returns the rows reset.
 */
export function resetPostsForRetry(
  db: Db,
  opts: { ids?: number[]; confirmLost?: boolean } = {},
): PlatformPost[] {
  const rows = listPosts(db, 'instagram').filter(
    (p) =>
      p.state === 'FAILED' &&
      (!opts.ids || opts.ids.includes(p.videoId)) &&
      (opts.confirmLost || !isLostPost(p)),
  )
  for (const p of rows) updatePost(db, p.id, { ...POST_RESET, state: p.action ? 'READY' : 'NEW' })
  return rows
}
