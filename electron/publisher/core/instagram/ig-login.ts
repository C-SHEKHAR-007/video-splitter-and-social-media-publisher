import { z } from 'zod'
import { FacebookApiError } from '../facebook/graph-client.js'

/*
 * Instagram API with Instagram Login ("direct": no Facebook Page needed). Business login:
 *   https://www.instagram.com/oauth/authorize?client_id&redirect_uri&response_type=code&scope&state
 *   POST https://api.instagram.com/oauth/access_token (code)          → short-lived token, user_id
 *   GET  https://graph.instagram.com/access_token?grant_type=ig_exchange_token → 60-day token
 *   GET  https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token → 60 more days
 *   GET  https://graph.instagram.com/{ver}/me?fields=user_id,username
 * Publishing then uses graph.instagram.com with this token. Reels are taken by URL (video_url): Meta
 * documents the resumable upload for Facebook Login only.
 */

export const IG_GRAPH_HOST = 'https://graph.instagram.com'
export const IG_AUTHORIZE_URL = 'https://www.instagram.com/oauth/authorize'
export const IG_TOKEN_URL = 'https://api.instagram.com/oauth/access_token'
export const INSTAGRAM_DIRECT_SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
] as const

export interface InstagramApp {
  /** The Instagram app ID (Meta app → Instagram → API setup with Instagram login), not the Facebook one. */
  appId: string
  appSecret: string
}

export interface InstagramToken {
  token: string
  /** ISO time the token stops working (60 days after it was issued or refreshed). */
  expiresAt: string
}

export function buildInstagramLoginUrl(
  app: Pick<InstagramApp, 'appId'>,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(IG_AUTHORIZE_URL)
  url.searchParams.set('client_id', app.appId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', INSTAGRAM_DIRECT_SCOPES.join(','))
  url.searchParams.set('state', state)
  // Straight to Instagram's own login (not "log in with Facebook").
  url.searchParams.set('enable_fb_login', 'false')
  return url.toString()
}

const ErrorBody = z
  .object({
    error: z
      .object({ message: z.string().optional(), code: z.number().optional(), type: z.string().optional() })
      .loose()
      .optional(),
    error_message: z.string().optional(),
    error_type: z.string().optional(),
    code: z.number().optional(),
  })
  .loose()

async function read<T>(res: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const text = await res.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new FacebookApiError(`Instagram ${what}: unexpected answer (HTTP ${res.status})`, {
      httpStatus: res.status,
    })
  }
  if (!res.ok) {
    const e = ErrorBody.safeParse(body)
    const message = e.success
      ? (e.data.error?.message ?? e.data.error_message ?? `HTTP ${res.status}`)
      : `HTTP ${res.status}`
    const code = e.success ? (e.data.error?.code ?? e.data.code) : undefined
    throw new FacebookApiError(`Instagram ${what}: ${message}`, { httpStatus: res.status, code })
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success)
    throw new FacebookApiError(`Instagram ${what}: unexpected answer`, { httpStatus: res.status })
  return parsed.data
}

/** Code → short-lived token → 60-day token. */
export async function exchangeInstagramCode(
  app: InstagramApp,
  code: string,
  redirectUri: string,
  deps: { fetch?: typeof fetch; now?: () => Date } = {},
): Promise<InstagramToken & { userId: string }> {
  const f = deps.fetch ?? fetch
  const form = new URLSearchParams({
    client_id: app.appId,
    client_secret: app.appSecret,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    // Instagram appends "#_" to the code in the redirect; it isn't part of it.
    code: code.replace(/#_$/, ''),
  })
  const short = await read(
    await f(IG_TOKEN_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) }),
    z.union([
      z
        .object({
          data: z
            .array(z.object({ access_token: z.string(), user_id: z.union([z.string(), z.number()]) }).loose())
            .min(1),
        })
        .loose(),
      z.object({ access_token: z.string(), user_id: z.union([z.string(), z.number()]) }).loose(),
    ]),
    'login',
  )
  const first: { access_token: string; user_id: string | number } =
    'access_token' in short && typeof short.access_token === 'string'
      ? (short as { access_token: string; user_id: string | number })
      : (short as { data: Array<{ access_token: string; user_id: string | number }> }).data[0]!
  const long = await exchangeForLongLived(app, first.access_token, deps)
  return { ...long, userId: String(first.user_id) }
}

export async function exchangeForLongLived(
  app: InstagramApp,
  shortToken: string,
  deps: { fetch?: typeof fetch; now?: () => Date } = {},
): Promise<InstagramToken> {
  const url = new URL(`${IG_GRAPH_HOST}/access_token`)
  url.searchParams.set('grant_type', 'ig_exchange_token')
  url.searchParams.set('client_secret', app.appSecret)
  url.searchParams.set('access_token', shortToken)
  const res = await read(
    await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(30_000) }),
    z.object({ access_token: z.string(), expires_in: z.number().optional() }).loose(),
    'token exchange',
  )
  return { token: res.access_token, expiresAt: expiry(res.expires_in, deps.now) }
}

/** Extends a long-lived token by 60 days (it must be at least 24 hours old and not expired). */
export async function refreshInstagramToken(
  token: string,
  deps: { fetch?: typeof fetch; now?: () => Date } = {},
): Promise<InstagramToken> {
  const url = new URL(`${IG_GRAPH_HOST}/refresh_access_token`)
  url.searchParams.set('grant_type', 'ig_refresh_token')
  url.searchParams.set('access_token', token)
  const res = await read(
    await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(30_000) }),
    z.object({ access_token: z.string(), expires_in: z.number().optional() }).loose(),
    'token refresh',
  )
  return { token: res.access_token, expiresAt: expiry(res.expires_in, deps.now) }
}

/** The professional account a token belongs to (its id is the one publishing uses). */
export async function instagramMe(
  token: string,
  version: string,
  deps: { fetch?: typeof fetch } = {},
): Promise<{ igUserId: string; username: string | undefined; accountType: string | undefined }> {
  const url = new URL(`${IG_GRAPH_HOST}/${version}/me`)
  url.searchParams.set('fields', 'user_id,username,account_type')
  url.searchParams.set('access_token', token)
  const res = await read(
    await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(30_000) }),
    z
      .object({
        id: z.union([z.string(), z.number()]).optional(),
        user_id: z.union([z.string(), z.number()]).optional(),
        username: z.string().optional(),
        account_type: z.string().optional(),
      })
      .loose(),
    'account lookup',
  )
  const id = res.user_id ?? res.id
  if (id === undefined) throw new FacebookApiError('Instagram account lookup: no account id in the answer')
  return { igUserId: String(id), username: res.username, accountType: res.account_type }
}

function expiry(expiresIn: number | undefined, now?: () => Date): string {
  const seconds = expiresIn && expiresIn > 0 ? expiresIn : 60 * 24 * 3600
  return new Date((now?.() ?? new Date()).getTime() + seconds * 1000).toISOString()
}
