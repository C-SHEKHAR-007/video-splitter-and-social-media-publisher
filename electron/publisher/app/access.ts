import { createHash } from 'node:crypto'
import { deleteAppState, getAppState, setAppState } from '../core/db/app-state.js'
import { nowIso } from '../core/utils/time.js'
import type { Publisher } from './context.js'
import { directToken, instagramMode } from './instagram-direct.js'

/*
 * A login Meta refuses (expired, revoked, a permission taken away). Told once, shown on Home until it is
 * fixed, and only tried again by itself once an hour: not with a job and a message every 30 seconds.
 * A new login, or Verify saying the login is fine, ends it at once.
 */

type Platform = 'facebook' | 'instagram'

interface Rejected {
  /** Which token was refused (a hash, never the token). */
  token: string
  at: string
  message: string
}

const TRY_AGAIN_MS = 60 * 60_000

const keyOf = (platform: Platform) => `${platform}_rejected` as const

function fingerprint(pub: Publisher, platform: Platform): string | null {
  const token =
    platform === 'instagram' && instagramMode(pub) === 'direct' ? directToken(pub) : pub.page()?.token
  return token ? createHash('sha256').update(token).digest('hex').slice(0, 16) : null
}

function stored(pub: Publisher, platform: Platform): Rejected | null {
  try {
    return JSON.parse(getAppState(pub.db, keyOf(platform)) ?? 'null') as Rejected | null
  } catch {
    return null
  }
}

/** The refused login, while it is still the one in use and nothing proved it works again. */
export function rejectedLogin(pub: Publisher, platform: Platform): Rejected | null {
  const r = stored(pub, platform)
  if (!r || r.token !== fingerprint(pub, platform)) return null
  const proof = getAppState(
    pub.db,
    platform === 'instagram' && instagramMode(pub) === 'direct'
      ? 'instagram_token_refreshed'
      : 'token_checked_at',
  )
  return proof && proof > r.at ? null : r
}

/** The background loop leaves this platform alone for now. */
export function loginOnHold(pub: Publisher, platform: Platform): boolean {
  const r = rejectedLogin(pub, platform)
  return r !== null && Date.now() - Date.parse(r.at) < TRY_AGAIN_MS
}

/** Remembers the refusal. True when it is news (the same token on the other platform isn't). */
export function noteRejected(pub: Publisher, platform: Platform, message: string): boolean {
  const token = fingerprint(pub, platform)
  if (!token) return true
  const other = rejectedLogin(pub, platform === 'facebook' ? 'instagram' : 'facebook')
  const news = rejectedLogin(pub, platform) === null && other?.token !== token
  setAppState(pub.db, keyOf(platform), JSON.stringify({ token, at: nowIso(), message } satisfies Rejected))
  return news
}

/** Meta took the login: whatever was wrong is over. */
export function noteAccepted(pub: Publisher, platform: Platform): void {
  if (stored(pub, platform)) deleteAppState(pub.db, keyOf(platform))
}
