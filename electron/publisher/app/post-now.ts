import { eq, inArray } from 'drizzle-orm'
import { jobs, videos } from '../core/db/schema.js'
import { decidePublish } from '../core/publisher/decision.js'
import type { PlanItem } from '../core/publisher/publish-service.js'
import { quotaFreesAt, quotaUsed, uploadsFreeAt, uploadsUsed } from '../core/scheduling/quota.js'
import { UserError } from '../core/utils/errors.js'
import { validateVideo } from '../core/validation/validate-service.js'
import type { Publisher } from './context.js'
import { getVideoRow, patchVideo } from './operations.js'

/*
 * "Post now" on Facebook from a list: the plan is shown as if the videos were set to post now, and
 * nothing is written until it is confirmed. Writing it first would let autopilot send the video while the
 * question is still open, and Cancel would leave it without its time.
 */

const CHANGEABLE = ['NEW', 'READY', 'HELD']

/** What posting these videos now would do (nothing is sent or written). */
export async function planPostNow(pub: Publisher, ids: number[]): Promise<PlanItem[]> {
  const config = pub.config()
  const now = pub.now()
  const rows = ids.length ? pub.db.select().from(videos).where(inArray(videos.id, ids)).all() : []
  const items: PlanItem[] = []
  let reels = config.publishing.quotaPer24h - quotaUsed(pub.db, now)
  let uploads = config.publishing.dailyUploadLimit - uploadsUsed(pub.db, now)
  for (const row of rows) {
    if (!CHANGEABLE.includes(row.state)) continue
    const video = { ...row, action: 'POST_NOW' as const, scheduledAt: null, state: 'READY' as const }
    const check = await validateVideo(video, { config, now, facebookConnected: true })
    if (check.errors.length) {
      items.push({ video, decision: { kind: 'invalid', reasons: check.errors } })
      continue
    }
    const decision = decidePublish(video, {
      now,
      reelQuotaLeft: reels,
      reelQuotaFreesAt: quotaFreesAt(pub.db, now),
      uploadsLeft: uploads,
      uploadsFreeAt: uploadsFreeAt(pub.db, now),
    })
    if (decision.kind === 'now') {
      uploads -= 1
      if (video.publishTarget === 'REEL') reels -= 1
    }
    items.push({ video, decision })
  }
  return items
}

/** The confirmed step, just before its run starts. A repeated click (same key) changes nothing more. */
export function setPostNow(pub: Publisher, ids: number[], idempotencyKey: string): void {
  if (pub.db.select().from(jobs).where(eq(jobs.idempotencyKey, idempotencyKey)).get()) return
  if (!ids.length) throw new UserError('Choose the videos to post now.')
  for (const id of ids) {
    const v = getVideoRow(pub, id)
    if (!CHANGEABLE.includes(v.state))
      throw new UserError(`#${id} changed meanwhile (${v.state}); nothing was sent for it.`)
  }
  for (const id of ids) {
    const v = getVideoRow(pub, id)
    patchVideo(pub, v, { action: 'POST_NOW', scheduledAt: null }, v.version)
  }
  pub.videosChanged(ids)
}
