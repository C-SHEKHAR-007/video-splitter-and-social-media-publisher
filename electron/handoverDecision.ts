import { isAbsolute } from 'node:path'
import { z } from 'zod'

/*
 * Update hand-over: a second launch sends this with the single-instance lock. When it is a newer
 * installed copy, the running (older) one quits at a safe point and starts it, so installing an update
 * never opens the old version again. Pure, so it is unit tested.
 */

const LaunchInfoSchema = z.object({
  app: z.literal('reel-studio'),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/),
  exe: z.string().min(1).max(4096),
  argv: z.array(z.string().max(4096)).max(64),
  packaged: z.boolean(),
})
export type LaunchInfo = z.infer<typeof LaunchInfoSchema>

/** The launch data, or null when it isn't ours (an older copy sends none). */
export function parseLaunchInfo(raw: unknown): LaunchInfo | null {
  const r = LaunchInfoSchema.safeParse(raw)
  return r.success ? r.data : null
}

/** -1, 0 or 1. Compares major.minor.patch; a pre-release comes before its release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core = '', pre] = v.split(/[-+]/, 2)
    return { nums: core.split('.').map((n) => Number(n) || 0), pre: v.includes('-') ? (pre ?? '') : null }
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d) return Math.sign(d)
  }
  if (x.pre === y.pre) return 0
  if (x.pre === null) return 1
  if (y.pre === null) return -1
  return x.pre < y.pre ? -1 : 1
}

/**
 * Hand over only to a newer, installed copy whose program exists: a dev build or an older copy just
 * brings the running window forward, as before.
 */
export function shouldHandOver(
  ourVersion: string,
  theirs: LaunchInfo | null,
  isFile: (path: string) => boolean,
): theirs is LaunchInfo {
  if (!theirs || !theirs.packaged) return false
  if (compareVersions(theirs.version, ourVersion) <= 0) return false
  return isAbsolute(theirs.exe) && isFile(theirs.exe)
}
