import { randomBytes } from 'node:crypto'
import type { InstagramDirectView, InstagramLoginState } from '@shared/publishing'
import { deleteAppState, getAppState, setAppState } from '../core/db/app-state.js'
import { startCallbackServer } from '../core/facebook/callback-server.js'
import {
  buildInstagramLoginUrl,
  exchangeInstagramCode,
  instagramMe,
  refreshInstagramToken,
  type InstagramApp,
  type InstagramToken,
} from '../core/instagram/ig-login.js'
import type { InstagramDeps } from '../core/instagram/publisher.js'
import { INSTAGRAM_REEL_SPEC } from '../core/media/instagram-spec.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import { saveStorageSettings, storageView, videoStorage, type StoragePatch } from './video-storage.js'

/*
 * Instagram can be connected two ways (the person picks on the Instagram screen):
 *   page:   Instagram API with Facebook Login: the professional account linked to the connected Page,
 *           the Page token, bytes uploaded straight to Instagram (no hosting).
 *           With video storage set up, Reels over 90 s go by link through it (video-storage.ts).
 *   direct: Instagram API with Instagram Login: its own login and token (60 days, refreshed here),
 *           no Facebook Page needed; every Reel goes by link through the person's own storage.
 * Facebook and Instagram connect and disconnect independently.
 */

export type InstagramMode = 'page' | 'direct'

export function instagramMode(pub: Publisher): InstagramMode | null {
  if (!getAppState(pub.db, 'instagram_user_id')) return null
  return getAppState(pub.db, 'instagram_login') === 'direct' ? 'direct' : 'page'
}

/** The Instagram app (direct login): its own ID and secret, not the Facebook app's. */
export function instagramApp(pub: Publisher): InstagramApp | undefined {
  const appId = pub.settings.get('ig.appId')
  const appSecret = safe(() => pub.store.get('instagram-app-secret'))
  return appId && appSecret ? { appId, appSecret } : undefined
}

/** Ready to post on Instagram: connected, with a usable token (and storage, for direct). */
export function instagramReady(pub: Publisher): boolean {
  const mode = instagramMode(pub)
  if (mode === 'page') return Boolean(pub.page())
  if (mode === 'direct') return Boolean(directToken(pub) && videoStorage(pub))
  return false
}

export function directToken(pub: Publisher): string | undefined {
  const token = safe(() => pub.store.get('instagram-user'))
  const expires = Date.parse(getAppState(pub.db, 'instagram_token_expires') ?? '')
  if (!token) return undefined
  if (Number.isFinite(expires) && expires <= pub.now().getTime()) return undefined
  return token
}

/** The pieces of InstagramDeps that differ for the direct login. */
export function directDeps(pub: Publisher): Pick<InstagramDeps, 'token' | 'hosting'> {
  const token = directToken(pub)
  if (!token)
    throw new UserError(
      'The Instagram login has expired or is missing. Log in to Instagram again (Instagram screen).',
    )
  const storage = videoStorage(pub)
  if (!storage)
    throw new UserError(
      'Instagram (direct login) needs your storage set up: Instagram screen → Video storage. Instagram fetches each video from there.',
    )
  return { token, hosting: hostingOf(storage) }
}

/** The hosting the Page-linked login uses: only for Reels over 90 s, when storage is set up. */
export function pageHosting(pub: Publisher): InstagramDeps['hosting'] {
  const storage = videoStorage(pub)
  return storage ? { ...hostingOf(storage), onlyAboveS: INSTAGRAM_REEL_SPEC.maxDurationS } : undefined
}

function hostingOf(
  storage: NonNullable<ReturnType<typeof videoStorage>>,
): NonNullable<InstagramDeps['hosting']> {
  return { upload: storage.upload, remove: storage.remove, keyFor: storage.keyFor }
}

/** The longest Reel Instagram can take now: 15 min by link when storage is set up, else 90 s. */
export function instagramMaxSeconds(pub: Publisher): number {
  return videoStorage(pub) ? INSTAGRAM_REEL_SPEC.maxLinkDurationS : INSTAGRAM_REEL_SPEC.maxDurationS
}

export function directView(pub: Publisher): InstagramDirectView {
  const s = (k: string) => pub.settings.get(k as never) ?? ''
  const expires = getAppState(pub.db, 'instagram_token_expires') ?? null
  return {
    appId: s('ig.appId'),
    appSecretSet: Boolean(safe(() => pub.store.get('instagram-app-secret'))),
    redirectUri: `http://localhost:${pub.opts.oauthPort || pub.config().facebook.oauthPort}/callback`,
    tokenExpiresAt: instagramMode(pub) === 'direct' ? expires : null,
    storage: storageView(pub),
  }
}

export interface DirectSettingsPatch {
  appId?: string
  appSecret?: string
  storage?: StoragePatch
}

export function saveDirectSettings(pub: Publisher, p: DirectSettingsPatch): string[] {
  const problems: string[] = []
  if (p.appId !== undefined && p.appId.trim() && !/^\d+$/.test(p.appId.trim()))
    problems.push('The Instagram app ID is a number (Meta app → Instagram → API setup with Instagram login).')
  if (problems.length) return problems
  if (p.storage) {
    const storageProblems = saveStorageSettings(pub, p.storage)
    if (storageProblems.length) return storageProblems
  }
  if (p.appId !== undefined) pub.settings.set('ig.appId', p.appId.trim() || null)
  if (p.appSecret !== undefined) {
    if (p.appSecret.trim()) pub.store.set('instagram-app-secret', p.appSecret.trim())
    else pub.store.delete('instagram-app-secret')
  }
  return []
}

/** Saves a direct-login token after checking it against Instagram; replaces any Page-linked account. */
export async function saveDirectAccount(
  pub: Publisher,
  t: InstagramToken,
): Promise<{ username: string | null }> {
  const me = await instagramMe(t.token, pub.config().facebook.graphApiVersion, { fetch: pub.opts.fetch })
  if (me.accountType && !/BUSINESS|CREATOR|MEDIA_CREATOR/i.test(me.accountType))
    throw new UserError(
      `@${me.username ?? me.igUserId} is a ${me.accountType.toLowerCase()} account. Publishing needs a professional (Business or Creator) account: switch it in the Instagram app (Settings → Account type).`,
    )
  pub.store.set('instagram-user', t.token)
  setAppState(pub.db, 'instagram_login', 'direct')
  setAppState(pub.db, 'instagram_user_id', me.igUserId)
  if (me.username) setAppState(pub.db, 'instagram_username', me.username)
  else deleteAppState(pub.db, 'instagram_username')
  setAppState(pub.db, 'instagram_token_expires', t.expiresAt)
  setAppState(pub.db, 'instagram_token_refreshed', pub.now().toISOString())
  return { username: me.username ?? null }
}

/** A long-lived token pasted from the Meta dashboard (Instagram → API setup → Generate token). */
export async function connectWithToken(pub: Publisher, token: string): Promise<{ username: string | null }> {
  const clean = token.trim()
  if (clean.length < 20) throw new UserError('That doesn’t look like an Instagram access token.')
  // Dashboard tokens are long-lived (60 days). Refreshing at once tells us the real expiry when it's
  // old enough; a brand-new one can't be refreshed yet (under 24 h), so assume 60 days.
  const refreshed = await refreshInstagramToken(clean, { fetch: pub.opts.fetch, now: pub.now }).catch(
    () => null,
  )
  return saveDirectAccount(
    pub,
    refreshed ?? {
      token: clean,
      expiresAt: new Date(pub.now().getTime() + 60 * 24 * 3600_000).toISOString(),
    },
  )
}

export function disconnectInstagram(pub: Publisher): void {
  if (instagramMode(pub) === 'direct') pub.store.delete('instagram-user')
  for (const k of [
    'instagram_user_id',
    'instagram_username',
    'instagram_login',
    'instagram_token_expires',
    'instagram_token_refreshed',
  ] as const)
    deleteAppState(pub.db, k)
}

/**
 * Keeps a direct-login token alive: tokens last 60 days and can be refreshed once they are a day old.
 * Refreshes when 30 days or less are left (checked by the scheduler a few times a day).
 */
export async function refreshDirectTokenIfDue(pub: Publisher): Promise<'refreshed' | 'not-due' | 'failed'> {
  if (instagramMode(pub) !== 'direct') return 'not-due'
  const token = directToken(pub)
  if (!token) return 'failed'
  const now = pub.now().getTime()
  const expires = Date.parse(getAppState(pub.db, 'instagram_token_expires') ?? '') || now
  const refreshedAt = Date.parse(getAppState(pub.db, 'instagram_token_refreshed') ?? '') || 0
  if (expires - now > 30 * 24 * 3600_000 || now - refreshedAt < 24 * 3600_000) return 'not-due'
  try {
    const t = await refreshInstagramToken(token, { fetch: pub.opts.fetch, now: pub.now })
    pub.store.set('instagram-user', t.token)
    setAppState(pub.db, 'instagram_token_expires', t.expiresAt)
    setAppState(pub.db, 'instagram_token_refreshed', pub.now().toISOString())
    return 'refreshed'
  } catch (err) {
    pub.logger.warn(
      { op: 'instagram-refresh', err: (err as Error).message },
      'could not refresh the Instagram token',
    )
    return 'failed'
  }
}

/** Browser login for the direct Instagram connection (same local callback as the Facebook login). */
export class InstagramLoginController {
  private state: InstagramLoginState = { state: 'idle' }
  private abort: AbortController | undefined
  private running: Promise<void> | undefined

  constructor(private readonly pub: Publisher) {}

  current(): InstagramLoginState {
    return this.state
  }

  start(): InstagramLoginState {
    if (this.running) return this.state
    const app = instagramApp(this.pub)
    if (!app)
      throw new UserError(
        'Add the Instagram app ID and secret first (Instagram screen → Direct login setup).',
      )
    const pub = this.pub
    this.abort = new AbortController()
    this.set({ state: 'waiting', url: '' })
    const stateToken = randomBytes(24).toString('hex')
    this.running = (async () => {
      const server = await startCallbackServer({
        port: pub.opts.oauthPort ?? pub.config().facebook.oauthPort,
        state: stateToken,
        timeoutMs: pub.opts.timing?.loginTimeoutMs ?? 5 * 60_000,
        signal: this.abort?.signal,
      })
      let code: string
      try {
        const url = buildInstagramLoginUrl(app, server.redirectUri, stateToken)
        this.set({ state: 'waiting', url })
        await pub.openUrl(url)
        code = await server.waitForCode()
      } finally {
        await server.close()
      }
      const token = await exchangeInstagramCode(app, code, server.redirectUri, {
        fetch: pub.opts.fetch,
        now: pub.now,
      })
      const { username } = await saveDirectAccount(pub, token)
      pub.audit(
        'you',
        'instagram-connected',
        `Instagram @${username ?? token.userId} connected (direct login)`,
        {
          platform: 'instagram',
        },
      )
      this.set({ state: 'done', username })
      pub.emit({ type: 'settings' })
      pub.videosChanged([])
    })()
      .catch((err: unknown) => this.set({ state: 'failed', error: (err as Error).message }))
      .finally(() => {
        this.running = undefined
        this.abort = undefined
      })
    return this.state
  }

  cancel(): InstagramLoginState {
    this.abort?.abort()
    if (!this.running) this.set({ state: 'idle' })
    return this.state
  }

  async settled(): Promise<void> {
    await this.running
  }

  private set(state: InstagramLoginState): void {
    this.state = state
    this.pub.emit({ type: 'instagram-login', login: state })
  }
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}
