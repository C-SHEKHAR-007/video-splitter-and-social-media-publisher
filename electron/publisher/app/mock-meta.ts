/**
 * Mock Meta (REEL_MOCK_META=1): a stateful stand-in for graph.facebook.com, rupload and the login
 * dialog, so the whole app can be tried and tested end to end without a Facebook Page. Nothing
 * leaves the machine. Never enabled unless that variable is set.
 */
import { createMockAzure, MOCK_AZURE } from './mock-azure.js'

export const MOCK_PAGE = { id: '101', name: 'Mock Page', token: 'MOCK-PAGE-TOKEN' }
export const MOCK_IG = { id: '17841400000000001', username: 'mock.reels' }

const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'read_insights',
  'instagram_manage_insights',
]

interface FbVideo {
  kind: 'reel' | 'video'
  bytes: number
  fileSize: number
  finished: boolean
  wants: 'published' | 'scheduled' | 'draft'
}

interface Container {
  caption: string
  bytes: number
  fileSize: number
  polls: number
  status: 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR'
  mediaId?: string
  /** The cover frame asked for (thumb_offset, ms). */
  thumbOffset?: number
}

type Reply = { status?: number; body: unknown }

/** Set on a request's params when Instagram (mock) was given a link: whether downloading it worked. */
const FETCHED = '__mockFetched'

const err = (message: string, code = 100): Reply => ({
  status: 400,
  body: { error: { message, code, type: 'OAuthException', fbtrace_id: 'MOCK' } },
})

export function createMockMeta(
  opts: {
    latencyMs?: number
    declineScopes?: string[]
    /**
     * How /me/accounts behaves: 'listed' (default); 'business' (empty, but the Page was shared at
     * login: a business-portfolio Page); 'none' (empty, no Page shared).
     */
    pages?: 'listed' | 'business' | 'none'
  } = {},
) {
  const pagesMode = opts.pages ?? 'listed'
  const fb = new Map<string, FbVideo>()
  const containers = new Map<string, Container>()
  const media: Array<{
    id: string
    caption: string
    permalink: string
    timestamp: string
    thumb_offset?: number
  }> = []
  let seq = 0
  const latency = opts.latencyMs ?? 120

  function route(
    method: string,
    path: string,
    p: Record<string, string>,
    headers: Headers,
    bytes: number,
  ): Reply {
    if (path === 'oauth/access_token')
      return {
        body: {
          access_token: p.grant_type === 'fb_exchange_token' ? 'MOCK-LONG-USER' : 'MOCK-SHORT-USER',
          token_type: 'bearer',
          expires_in: 5_184_000,
        },
      }
    if (path === 'debug_token') {
      const page = p.input_token === MOCK_PAGE.token
      return {
        body: {
          data: {
            is_valid: true,
            app_id: (p.access_token ?? '').split('|')[0],
            type: page ? 'PAGE' : 'USER',
            profile_id: page ? MOCK_PAGE.id : undefined,
            granular_scopes:
              pagesMode === 'none'
                ? []
                : ['pages_show_list', 'pages_manage_posts'].map((scope) => ({
                    scope,
                    target_ids: [MOCK_PAGE.id],
                  })),
            scopes: SCOPES.filter((s) => !opts.declineScopes?.includes(s)),
            expires_at: page ? 0 : Math.floor(Date.now() / 1000) + 5_184_000,
          },
        },
      }
    }
    if (path === 'me') return { body: { id: '9001', name: 'Mock Person' } }
    if (path === 'me/accounts')
      return {
        body: {
          data:
            pagesMode !== 'listed'
              ? []
              : [
                  {
                    id: MOCK_PAGE.id,
                    name: MOCK_PAGE.name,
                    access_token: MOCK_PAGE.token,
                    tasks: ['CREATE_CONTENT'],
                  },
                ],
        },
      }
    // Like Meta: `tasks` exists only on /me/accounts, never on the Page itself.
    if (path === MOCK_PAGE.id && p.fields?.split(',').includes('tasks'))
      return err('(#100) Tried accessing nonexisting field (tasks)')
    if (path === MOCK_PAGE.id && p.fields?.includes('access_token'))
      return { body: { id: MOCK_PAGE.id, name: MOCK_PAGE.name, access_token: MOCK_PAGE.token } }
    if (path === MOCK_PAGE.id)
      return {
        body: {
          id: MOCK_PAGE.id,
          instagram_business_account: { id: MOCK_IG.id, username: MOCK_IG.username },
        },
      }

    // Facebook Reels
    if (path === `${MOCK_PAGE.id}/video_reels`) {
      if (p.upload_phase === 'start') {
        const id = `R${++seq}`
        fb.set(id, { kind: 'reel', bytes: 0, fileSize: 0, finished: false, wants: 'published' })
        return { body: { video_id: id, upload_url: `https://rupload.facebook.com/video-upload/v26.0/${id}` } }
      }
      const v = fb.get(p.video_id ?? '')
      if (!v) return err('Unknown video')
      if (v.bytes < v.fileSize) return err('Upload not complete')
      v.finished = true
      v.wants =
        p.video_state === 'SCHEDULED' ? 'scheduled' : p.video_state === 'DRAFT' ? 'draft' : 'published'
      return { body: { success: true, post_id: `${MOCK_PAGE.id}_${p.video_id}` } }
    }
    if (path.startsWith('video-upload/')) {
      const v = fb.get(path.slice('video-upload/'.length))
      if (!v) return err('Unknown video')
      v.fileSize = Number(headers.get('file_size'))
      if (Number(headers.get('offset')) !== v.bytes) return err('Bad offset')
      v.bytes += bytes
      return { body: { success: true } }
    }

    // Facebook Page videos (chunked)
    if (path === `${MOCK_PAGE.id}/videos`) {
      if (p.upload_phase === 'start') {
        const id = `V${++seq}`
        const size = Number(p.file_size)
        fb.set(id, { kind: 'video', bytes: 0, fileSize: size, finished: false, wants: 'published' })
        const end = Math.min(4 * 1024 * 1024, size)
        return {
          body: { upload_session_id: `S-${id}`, video_id: id, start_offset: '0', end_offset: String(end) },
        }
      }
      const id = (p.upload_session_id ?? '').replace(/^S-/, '')
      const v = fb.get(id)
      if (!v) return err('Unknown upload session')
      if (p.upload_phase === 'transfer') {
        const size = Number(/<blob:(\d+)>/.exec(p.video_file_chunk ?? '')?.[1] ?? 0)
        v.bytes += size
        const end = Math.min(v.bytes + 4 * 1024 * 1024, v.fileSize)
        return { body: { start_offset: String(v.bytes), end_offset: String(end) } }
      }
      if (v.bytes < v.fileSize) return err('Upload not complete')
      v.finished = true
      v.wants =
        p.published === 'true' ? 'published' : p.unpublished_content_type === 'DRAFT' ? 'draft' : 'scheduled'
      return { body: { success: true } }
    }

    // Instagram
    if (path === `${MOCK_IG.id}/media`) {
      if (method === 'GET') return { body: { data: [...media].reverse() } }
      const id = `C${++seq}`
      // By URL: Instagram fetches the file itself (checked in fetchFn), so there are no bytes to wait for;
      // a link it could not download ends in ERROR, as on Instagram.
      const byUrl = Boolean(p.video_url)
      containers.set(id, {
        caption: p.caption ?? '',
        bytes: byUrl ? 1 : 0,
        fileSize: byUrl ? 1 : 0,
        polls: 1,
        status: byUrl && p[FETCHED] !== 'ok' ? 'ERROR' : 'IN_PROGRESS',
        ...(p.thumb_offset !== undefined ? { thumbOffset: Number(p.thumb_offset) } : {}),
      })
      return { body: { id } }
    }
    if (path === `${MOCK_IG.id}/media_publish`) {
      const c = containers.get(p.creation_id ?? '')
      if (!c) return err('Unknown container')
      if (c.status !== 'FINISHED') return err('Media ID is not available', 9007)
      const mediaId = `M${++seq}`
      c.status = 'PUBLISHED'
      c.mediaId = mediaId
      media.push({
        id: mediaId,
        caption: c.caption,
        permalink: `https://www.instagram.com/reel/${mediaId}/`,
        timestamp: new Date().toISOString(),
        ...(c.thumbOffset !== undefined ? { thumb_offset: c.thumbOffset } : {}),
      })
      return { body: { id: mediaId } }
    }
    if (path === `${MOCK_IG.id}/content_publishing_limit`)
      return { body: { data: [{ quota_usage: media.length, config: { quota_total: 100 } }] } }
    if (path === `${MOCK_IG.id}/insights`) return { body: { data: accountInsights(p.metric ?? '') } }
    if (path.startsWith('ig-api-upload/')) {
      const c = containers.get(path.slice('ig-api-upload/'.length))
      if (!c) return err('Unknown container')
      c.fileSize = Number(headers.get('file_size'))
      c.bytes += bytes
      return { body: { success: true, message: 'Upload successful.' } }
    }

    // Insights for one post
    const insights = /^(.+)\/(video_insights|insights)$/.exec(path)
    if (insights) return { body: { data: postInsights(insights[1] ?? '', p.metric ?? '') } }

    // GET /{id}: an Instagram media, a container, or a Facebook video's status
    const m = media.find((x) => x.id === path)
    if (m) return { body: { id: m.id, permalink: m.permalink } }
    const c = containers.get(path)
    if (c) {
      if (c.status === 'IN_PROGRESS' && c.fileSize > 0 && c.bytes >= c.fileSize) {
        if (c.polls > 0) c.polls -= 1
        else c.status = 'FINISHED'
      }
      return { body: { id: path, status_code: c.status, status: `${c.status}: mock` } }
    }
    const v = fb.get(path)
    if (v) return { body: fbStatus(path, v) }
    return err(`Unsupported get request. Object with ID '${path}' does not exist`)
  }

  /** Mock Azure Blob Storage (https://mockreel.blob.core.windows.net/…), the MOCK_AZURE account. */
  const azure = createMockAzure({ accountName: MOCK_AZURE.accountName, key: MOCK_AZURE.key })

  /** Mock S3-compatible storage (https://mock-storage.test/{bucket}/{key}) for the direct Instagram login. */
  const objects = new Map<string, Uint8Array>()
  /** URLs Instagram (mock) was asked to fetch videos from. */
  const fetchedVideoUrls: string[] = []

  async function storage(url: URL, init: RequestInit): Promise<Response> {
    const key = decodeURIComponent(url.pathname)
    const method = init.method ?? 'GET'
    if (method === 'PUT') {
      const auth = new Headers(init.headers).get('authorization') ?? ''
      if (!auth.startsWith('AWS4-HMAC-SHA256 '))
        return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })
      objects.set(key, new Uint8Array(await new Response(init.body ?? null).arrayBuffer()))
      return new Response('', { status: 200 })
    }
    if (method === 'DELETE') {
      objects.delete(key)
      return new Response('', { status: 204 })
    }
    const data = objects.get(key)
    if (!data) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 })
    if (!url.searchParams.get('X-Amz-Signature'))
      return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })
    return new Response(data as Uint8Array<ArrayBuffer>, { status: 200 })
  }

  /** Instagram API with Instagram Login: its own OAuth and graph.instagram.com. */
  function instagramDirect(url: URL): Reply | null {
    if (url.host === 'api.instagram.com' && url.pathname === '/oauth/access_token')
      return {
        body: {
          data: [
            {
              access_token: 'MOCK-IG-SHORT',
              user_id: MOCK_IG.id,
              permissions: 'instagram_business_basic,instagram_business_content_publish',
            },
          ],
        },
      }
    if (url.host !== 'graph.instagram.com') return null
    if (url.pathname === '/access_token' || url.pathname === '/refresh_access_token')
      return {
        body: {
          access_token: url.pathname === '/access_token' ? 'MOCK-IG-LONG' : `MOCK-IG-REFRESHED-${++seq}`,
          token_type: 'bearer',
          expires_in: 5_183_944,
        },
      }
    if (/^\/v\d+\.\d+\/me$/.test(url.pathname))
      return { body: { user_id: MOCK_IG.id, username: MOCK_IG.username, account_type: 'BUSINESS' } }
    return null // the publishing calls behave as on graph.facebook.com
  }

  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    if (latency) await new Promise((r) => setTimeout(r, latency))
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (url.host === 'mock-storage.test') return storage(url, init)
    if (url.host.endsWith('.blob.core.windows.net')) return azure.handle(url, init)
    const path = url.pathname
      .replace(/^\/v\d+\.\d+\//, '')
      .replace(/^\/video-upload\/v\d+\.\d+\//, 'video-upload/')
      .replace(/^\/ig-api-upload\/v\d+\.\d+\//, 'ig-api-upload/')
      .replace(/^\//, '')
    const params: Record<string, string> = Object.fromEntries(url.searchParams)
    let bytes = 0
    const body = init.body
    if (body instanceof URLSearchParams) Object.assign(params, Object.fromEntries(body))
    else if (body instanceof FormData) {
      for (const [k, v] of body.entries()) params[k] = typeof v === 'string' ? v : `<blob:${v.size}>`
    } else if (body instanceof Uint8Array) bytes = body.byteLength
    // Instagram downloads a video it is given by link (either login), as anyone on the internet would.
    if (params.video_url) {
      fetchedVideoUrls.push(params.video_url)
      const got = await fetchFn(params.video_url).catch(() => null)
      params[FETCHED] = got?.ok ? 'ok' : 'failed'
    }
    const reply =
      instagramDirect(url) ?? route(init.method ?? 'GET', path, params, new Headers(init.headers), bytes)
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  /** "Opens the browser": answers the login callback as if the user approved everything. */
  const openUrl = async (loginUrl: string): Promise<boolean> => {
    const u = new URL(loginUrl)
    const redirect = u.searchParams.get('redirect_uri')
    const state = u.searchParams.get('state')
    if (!redirect || !state) return false
    setTimeout(() => {
      const back = new URL(redirect)
      back.searchParams.set('code', 'MOCK-CODE')
      back.searchParams.set('state', state)
      void fetch(back).catch(() => undefined)
    }, 300)
    return true
  }

  return { fetch: fetchFn, openUrl, media, fb, containers, objects, azure, fetchedVideoUrls }
}

function fbStatus(id: string, v: FbVideo) {
  if (!v.finished) {
    const done = v.fileSize > 0 && v.bytes >= v.fileSize
    return {
      id,
      ...(v.kind === 'video' ? { published: true } : {}),
      status: {
        video_status: done ? 'upload_complete' : 'uploading',
        uploading_phase: { status: done ? 'complete' : 'in_progress', bytes_transferred: v.bytes },
        processing_phase: { status: 'not_started' },
        publishing_phase: { status: 'not_started' },
      },
    }
  }
  return {
    id,
    permalink_url: `/${v.kind === 'reel' ? 'reel' : 'videos'}/${id}`,
    ...(v.kind === 'video' ? { published: v.wants === 'published' } : {}),
    status: {
      video_status: 'ready',
      uploading_phase: { status: 'complete', bytes_transferred: v.bytes },
      processing_phase: { status: 'complete' },
      publishing_phase: {
        status: 'complete',
        publish_status: v.wants,
        publish_time: new Date().toISOString(),
      },
    },
  }
}

/** Stable made-up numbers per post, so charts look alive in mock mode. */
function postInsights(id: string, metric: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const base = 500 + (h % 9500)
  const values: Record<string, number> = {
    views: base,
    plays: base,
    reach: Math.round(base * 0.7),
    likes: Math.round(base * 0.06),
    comments: Math.round(base * 0.008),
    shares: Math.round(base * 0.01),
    saved: Math.round(base * 0.012),
    total_interactions: Math.round(base * 0.09),
    ig_reels_avg_watch_time: 4000 + (h % 9000),
    blue_reels_play_count: base,
    post_impressions_unique: Math.round(base * 0.7),
    post_video_avg_time_watched: 4000 + (h % 9000),
    post_video_social_actions: Math.round(base * 0.08),
  }
  return metric
    .split(',')
    .filter((name) => name in values)
    .map((name) => ({ name, period: 'lifetime', values: [{ value: values[name] }] }))
}

function accountInsights(metric: string) {
  return metric.split(',').map((name) => ({ name, period: 'day', values: [{ value: 100 }] }))
}
