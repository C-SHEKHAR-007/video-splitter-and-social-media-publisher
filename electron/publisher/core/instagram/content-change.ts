import type { Db } from '../db/client.js'
import { findPost, updatePost } from '../db/platform-post-repository.js'
import { isLostPost } from '../domain/states.js'
import { UserError } from '../utils/errors.js'

/**
 * The caption and hashtags are fixed in Instagram's container when a post is prepared. After an edit the
 * prepared upload is dropped, so the post is prepared again with the new text.
 */
export function dropPreparedUpload(db: Db, videoId: number, now: Date): void {
  const post = findPost(db, videoId, 'instagram')
  if (!post || post.state === 'PUBLISHING' || post.state === 'PUBLISHED' || isLostPost(post)) return
  const busy = post.lockExpiresAt !== null && Date.parse(post.lockExpiresAt) > now.getTime()
  if (busy)
    throw new UserError(`#${videoId} is being sent to Instagram right now. Try again in a few minutes.`)
  if (!post.containerId) return
  updatePost(db, post.id, {
    state: post.state === 'UPLOADED' || post.state === 'UPLOADING' ? 'READY' : post.state,
    containerId: null,
    containerCreatedAt: null,
    uploadPath: null,
  })
}
