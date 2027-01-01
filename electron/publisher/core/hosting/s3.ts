import { createHash, createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { FacebookApiError } from '../facebook/graph-client.js'

/*
 * A minimal S3-compatible client (AWS S3, Cloudflare R2, Backblaze B2, MinIO, Wasabi…), Signature V4,
 * no SDK. Instagram's direct login (Instagram API with Instagram Login) only takes Reels by URL, so each
 * video is put in the user's own bucket, Instagram is given a short-lived presigned GET URL, and the
 * object is deleted once Instagram has copied it. Path-style URLs (`{endpoint}/{bucket}/{key}`) unless `virtualHosted`.
 */

export interface StorageConfig {
  /** e.g. https://s3.eu-central-1.amazonaws.com or https://<account>.r2.cloudflarestorage.com */
  endpoint: string
  /** e.g. eu-central-1; R2 uses "auto". */
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** Folder inside the bucket. */
  prefix?: string
  /** Set for a public bucket/CDN: Instagram gets `${publicBaseUrl}/${key}` instead of a presigned URL. */
  publicBaseUrl?: string
  /** `{bucket}.{endpoint host}/{key}` instead of `{endpoint}/{bucket}/{key}` (AWS's preferred style). */
  virtualHosted?: boolean
}

export interface StoredObject {
  key: string
  /** The URL Instagram fetches. */
  url: string
}

const UNSIGNED = 'UNSIGNED-PAYLOAD'
const EMPTY_SHA256 = createHash('sha256').update('').digest('hex')

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest()

/** RFC 3986 encoding as SigV4 wants it ('/' kept in paths). */
export function encodeRfc3986(s: string, keepSlash = false): string {
  return encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, keepSlash ? '/' : '%2F')
}

function amzDate(now: Date): { date: string; stamp: string } {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
  return { date: stamp.slice(0, 8), stamp }
}

function signingKey(secret: string, date: string, region: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request')
}

function objectUrl(cfg: StorageConfig, key: string): URL {
  const base = new URL(cfg.endpoint.replace(/\/+$/, ''))
  if (cfg.virtualHosted)
    return new URL(`${base.protocol}//${cfg.bucket}.${base.host}/${encodeRfc3986(key, true)}`)
  return new URL(`${base.origin}/${encodeRfc3986(cfg.bucket)}/${encodeRfc3986(key, true)}`)
}

/** The full object key for a file name (prefix applied). */
export function objectKey(cfg: Pick<StorageConfig, 'prefix'>, name: string): string {
  const prefix = (cfg.prefix ?? '').replace(/^\/+|\/+$/g, '')
  return prefix ? `${prefix}/${name}` : name
}

/**
 * A presigned GET URL (query-string auth), valid for `expiresSeconds` (max 7 days).
 * Matches AWS's documented example for SigV4 query-string signing.
 */
export function presignGet(
  cfg: StorageConfig,
  key: string,
  expiresSeconds: number,
  now = new Date(),
): string {
  const url = objectUrl(cfg, key)
  const { date, stamp } = amzDate(now)
  const scope = `${date}/${cfg.region}/s3/aws4_request`
  const query: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${scope}`],
    ['X-Amz-Date', stamp],
    ['X-Amz-Expires', String(Math.min(604_800, Math.max(1, Math.round(expiresSeconds))))],
    ['X-Amz-SignedHeaders', 'host'],
  ]
  const canonicalQuery = query
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const canonical = ['GET', url.pathname, canonicalQuery, `host:${url.host}\n`, 'host', UNSIGNED].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')
  const signature = createHmac('sha256', signingKey(cfg.secretAccessKey, date, cfg.region))
    .update(toSign)
    .digest('hex')
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`
}

/** Authorization headers for a request signed in the header (payload unsigned: streamed uploads). */
export function signedHeaders(
  cfg: StorageConfig,
  method: string,
  url: URL,
  extra: Record<string, string>,
  payloadHash: string,
  now: Date,
): Record<string, string> {
  const { date, stamp } = amzDate(now)
  const scope = `${date}/${cfg.region}/s3/aws4_request`
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': stamp,
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k.toLowerCase(), v])),
  }
  const names = Object.keys(headers).sort()
  const canonicalHeaders = names.map((n) => `${n}:${headers[n]!.trim()}\n`).join('')
  const canonical = [method, url.pathname, '', canonicalHeaders, names.join(';'), payloadHash].join('\n')
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')
  const signature = createHmac('sha256', signingKey(cfg.secretAccessKey, date, cfg.region))
    .update(toSign)
    .digest('hex')
  // The host header is signed but sent by fetch itself.
  const sent = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'host'))
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  }
}

export interface StorageDeps {
  fetch?: typeof fetch
  now?: () => Date
}

/**
 * Sends a file. A connection problem gets the same error type as Meta's, so the post waits and is tried
 * again; a problem reading the file itself stays what it is.
 */
export async function sendFile(deps: StorageDeps, url: URL | string, init: RequestInit): Promise<Response> {
  try {
    return await (deps.fetch ?? fetch)(url, init)
  } catch (err) {
    const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code ?? ''
    const reading = /^(ENOENT|EACCES|EPERM|EIO|EISDIR)$/
    if (reading.test(code(err)) || reading.test(code((err as Error).cause))) throw err
    throw new FacebookApiError(`Network error reaching your video storage: ${(err as Error).message}`)
  }
}

async function check(res: Response, what: string): Promise<void> {
  if (res.ok) return
  const body = await res.text().catch(() => '')
  const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1]
  const message = /<Message>([^<]+)<\/Message>/.exec(body)?.[1]
  // Same error type as Meta's, so the publisher's retry rules apply: 5xx retried, 4xx (bad keys,
  // missing bucket) reported at once.
  throw new FacebookApiError(
    `Storage ${what} failed: HTTP ${res.status}${code ? ` ${code}` : ''}${message ? ` (${message})` : ''}`,
    { httpStatus: res.status },
  )
}

/** Uploads a local file (streamed) and returns the URL Instagram should fetch. */
export async function putFile(
  cfg: StorageConfig,
  key: string,
  filePath: string,
  deps: StorageDeps = {},
  urlLifetimeSeconds = 24 * 3600,
): Promise<StoredObject> {
  const size = (await stat(filePath)).size
  const url = objectUrl(cfg, key)
  const now = deps.now?.() ?? new Date()
  const headers = signedHeaders(
    cfg,
    'PUT',
    url,
    { 'content-type': 'video/mp4', 'content-length': String(size) },
    UNSIGNED,
    now,
  )
  const body = Readable.toWeb(createReadStream(filePath)) as unknown as RequestInit['body']
  const res = await sendFile(deps, url, {
    method: 'PUT',
    headers,
    body,
    // Node's fetch needs this for a streamed body.
    duplex: 'half',
    signal: AbortSignal.timeout(30 * 60_000),
  } as RequestInit)
  await check(res, 'upload')
  return { key, url: publicUrl(cfg, key) ?? presignGet(cfg, key, urlLifetimeSeconds, now) }
}

/** Uploads a small text object (the connection test). */
export async function putText(
  cfg: StorageConfig,
  key: string,
  text: string,
  deps: StorageDeps = {},
): Promise<void> {
  const url = objectUrl(cfg, key)
  const data = Buffer.from(text)
  const headers = signedHeaders(
    cfg,
    'PUT',
    url,
    { 'content-type': 'text/plain', 'content-length': String(data.length) },
    createHash('sha256').update(data).digest('hex'),
    deps.now?.() ?? new Date(),
  )
  const res = await (deps.fetch ?? fetch)(url, {
    method: 'PUT',
    headers,
    body: data,
    signal: AbortSignal.timeout(60_000),
  })
  await check(res, 'upload')
}

export async function deleteObject(cfg: StorageConfig, key: string, deps: StorageDeps = {}): Promise<void> {
  const url = objectUrl(cfg, key)
  const headers = signedHeaders(cfg, 'DELETE', url, {}, EMPTY_SHA256, deps.now?.() ?? new Date())
  const res = await (deps.fetch ?? fetch)(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(60_000),
  })
  if (res.status === 404) return
  await check(res, 'delete')
}

export function publicUrl(cfg: StorageConfig, key: string): string | undefined {
  if (!cfg.publicBaseUrl) return undefined
  return `${cfg.publicBaseUrl.replace(/\/+$/, '')}/${encodeRfc3986(key, true)}`
}

/**
 * Proves the whole path works before Instagram depends on it: upload a small file, fetch it back through
 * the URL Instagram would get (anonymously, as Instagram does), then delete it.
 */
export async function testStorage(cfg: StorageConfig, deps: StorageDeps = {}): Promise<{ url: string }> {
  const key = objectKey(cfg, `reel-studio-test-${Date.now()}.txt`)
  await putText(cfg, key, 'Reel Studio storage test', deps)
  try {
    const url = publicUrl(cfg, key) ?? presignGet(cfg, key, 600, deps.now?.() ?? new Date())
    const res = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok)
      throw new Error(
        `The file was uploaded but can't be downloaded from its link (HTTP ${res.status}); Instagram could not fetch it either.${
          cfg.publicBaseUrl ? ' Check the public URL.' : ''
        }`,
      )
    if ((await res.text()) !== 'Reel Studio storage test')
      throw new Error('The link returned something else.')
    return { url: url.split('?')[0]! }
  } finally {
    await deleteObject(cfg, key, deps).catch(() => undefined)
  }
}
