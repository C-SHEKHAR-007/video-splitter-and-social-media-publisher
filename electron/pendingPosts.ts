import type { Overview } from '@shared/publishing'

/** Something is scheduled or on its way: closing the window should keep publishing going. */
export function hasPendingPosts(o: Pick<Overview, 'counts' | 'instagramCounts'>): boolean {
  const c = o.counts
  const fb = c.READY + c.HELD + c.SCHEDULED + c.UPLOADING + c.PROCESSING + c.FINISHING
  // Posts being uploaded or published count too: closing the window mustn't stop them halfway.
  const ig = (['READY', 'UPLOADING', 'UPLOADED', 'PUBLISHING', 'HELD'] as const).reduce(
    (t, k) => t + (o.instagramCounts[k] ?? 0),
    0,
  )
  return fb + ig > 0
}

/**
 * Keep running after the last window closed? `now`: what the publisher says, or null when it can't tell
 * (restarting, or its data is on a disk that isn't there). "Can't tell" is not "nothing": then what it
 * last said counts, and with Start at login the app is there for posting anyway.
 */
export function keepPublishing(
  now: Pick<Overview, 'counts' | 'instagramCounts'> | null,
  last: Pick<Overview, 'counts' | 'instagramCounts'> | null,
  startAtLogin: boolean,
): boolean {
  if (now) return hasPendingPosts(now)
  return last ? hasPendingPosts(last) : startAtLogin
}
