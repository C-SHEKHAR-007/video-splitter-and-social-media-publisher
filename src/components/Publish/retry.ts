import { askConfirm } from '@/store/confirmStore'
import { act, pub, usePublishStore } from '@/store/publishStore'
import { retryText } from './format'

/*
 * Retry for failed posts. A post that may be live already (`lost`) is never retried along with others:
 * it takes its own click and a question, because posting it again could show it twice.
 */

type Platform = 'facebook' | 'instagram'

/** One video's Retry button. */
export async function retryOne(
  platform: Platform,
  v: { id: number; lost: boolean; draft?: boolean },
): Promise<void> {
  const name = platform === 'facebook' ? 'Facebook' : 'Instagram'
  if (
    v.lost &&
    !(await askConfirm({
      title: 'Send it again?',
      message: `This post is no longer on ${name}: it may have been deleted there. Check first: if it is still live, sending it again posts it twice.`,
      confirmLabel: 'Send again',
      tone: 'danger',
    }))
  )
    return
  await retry(platform, [v.id], { confirmLost: v.lost, drafts: v.draft })
}

/**
 * Lost posts that were deleted on purpose: skipped, which settles them for good (never checked or sent
 * again).
 */
export async function settleDeleted(platform: Platform, ids: number[]): Promise<void> {
  const name = platform === 'facebook' ? 'Facebook' : 'Instagram'
  const one = ids.length === 1
  if (
    !ids.length ||
    !(await askConfirm({
      title: one ? 'Was this post deleted?' : `Were these ${ids.length} posts deleted?`,
      message: `${one ? 'It is' : 'They are'} marked as skipped on ${name} and won’t be checked or sent again. This can’t be undone.`,
      confirmLabel: one ? 'It was deleted' : 'They were deleted',
    }))
  )
    return
  const patch = { action: 'SKIP' as const }
  await act(
    pub('bulkUpdate', { ids, patch: platform === 'instagram' ? { instagram: patch } : patch }),
    (r) =>
      `${r.updated} post(s) marked as deleted${r.skipped.length ? `; ${r.skipped.length} unchanged (${r.skipped[0]?.reason})` : ''}`,
  )
}

/** Retry for several (or all): the ones that may be live already are left alone, and the message says so. */
export const retryMany = (platform: Platform, ids?: number[]) => retry(platform, ids, {})

async function retry(
  platform: Platform,
  ids: number[] | undefined,
  o: { confirmLost?: boolean; drafts?: boolean },
): Promise<void> {
  const params = { ...(ids ? { ids } : {}), ...(o.confirmLost ? { confirmLost: true } : {}) }
  const autopilot = usePublishStore.getState().scheduler?.autopilot ?? false
  await act(
    platform === 'facebook'
      ? pub('retry', { ...params, ...(o.drafts ? { drafts: true } : {}) })
      : pub('instagramRetry', params),
    (r) => retryText(platform, r, autopilot),
  )
}
