import type { MediaInfo, SpecIssue } from '../domain/media.js'
import type { PublishTarget } from '../domain/states.js'
import { checkPageVideoSpec } from './page-video-spec.js'
import { checkReelSpec, REEL_SPEC } from './reel-spec.js'

export interface TargetRules {
  reelMaxDurationS: number
  /**
   * The Reel was chosen by hand: a longer video stays a Reel, with a warning instead of an error
   * (Meta documents 3–90 s for Reels made through the API; Facebook itself takes longer Reels).
   */
  manual?: boolean
}

/** Short videos go to the Reels API; anything longer becomes a regular Page video. */
export function chooseTarget(durationS: number | null, rules: TargetRules): PublishTarget {
  return durationS !== null && durationS > rules.reelMaxDurationS + REEL_SPEC.durationToleranceS
    ? 'VIDEO'
    : 'REEL'
}

export function checkSpecFor(
  target: PublishTarget,
  info: MediaInfo,
  fileSize: number,
  rules: TargetRules,
): SpecIssue[] {
  if (target !== 'REEL') return checkPageVideoSpec(info, fileSize)
  if (!rules.manual) return checkReelSpec(info, rules.reelMaxDurationS)
  const issues = checkReelSpec(info, Number.POSITIVE_INFINITY)
  const d = info.durationS
  if (d !== null && d > rules.reelMaxDurationS + REEL_SPEC.durationToleranceS)
    issues.push({
      level: 'warning',
      code: 'DURATION_LONG_REEL',
      message: `${Math.round(d)} s is longer than the ${rules.reelMaxDurationS} s Reel limit Meta documents for the API; if Facebook refuses it, post it as a Page video`,
    })
  return issues
}

export const TARGET_LABEL: Record<PublishTarget, string> = { REEL: 'Reel', VIDEO: 'Page video' }
