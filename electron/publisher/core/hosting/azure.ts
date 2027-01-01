import { createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { FacebookApiError } from '../facebook/graph-client.js'
import { sendFile, type StorageDeps, type StoredObject } from './s3.js'

/*
 * A minimal Azure Blob Storage client, no SDK. Every request is authorised by a service SAS signed with
 * the account key, scoped to one blob (or, for listing, to the container) and valid for minutes: the
 * same kind of link Instagram is given, read-only, to fetch a video.
 *
 * The container may hold other things (the user shares one), so everything Reel Studio writes lives
 * under its own folder (`prefix`) with names starting `reel-studio-`; nothing else is ever listed as
 * ours or deleted (see isOurs).
 */

export interface AzureConfig {
  accountName: string
  /** Base64 account key from the connection string. */
  accountKey: string
  container: string
  /** Folder inside the container that holds Reel Studio's files. */
  prefix: string
  /** https://{account}.blob.core.windows.net unless the connection string names a BlobEndpoint. */
  blobEndpoint: string
}

export const AZURE_VERSION = '2022-11-02'
/** The folder Reel Studio uses inside the container. */
export const AZURE_DEFAULT_PREFIX = 'reel-studio'

/**
 * Parses an Azure Storage connection string
 * (`DefaultEndpointsProtocol=https;AccountName=…;AccountKey=…;EndpointSuffix=core.windows.net`).
 * Only account-key strings work: the key signs every link.
 */
export function parseConnectionString(
  conn: string,
  container: string,
  prefix = AZURE_DEFAULT_PREFIX,
): AzureConfig {
  const parts = new Map<string, string>()
  for (const part of conn
    .trim()
    .replace(/^["']|["']$/g, '')
    .split(';')) {
    const at = part.indexOf('=')
    if (at > 0) parts.set(part.slice(0, at).trim(), part.slice(at + 1).trim())
  }
  const accountName = parts.get('AccountName')
  const accountKey = parts.get('AccountKey')
  if (!accountName || !accountKey)
    throw new Error(
      'The connection string needs AccountName and AccountKey (Azure portal → Storage account → Access keys).',
    )
  if (!container.trim()) throw new Error('Give the container name.')
  const protocol = parts.get('DefaultEndpointsProtocol') ?? 'https'
  const suffix = parts.get('EndpointSuffix') ?? 'core.windows.net'
  const blobEndpoint = (parts.get('BlobEndpoint') ?? `${protocol}://${accountName}.blob.${suffix}`).replace(
    /\/+$/,
    '',
  )
  return {
    accountName,
    accountKey,
    container: container.trim(),
    prefix: prefix.replace(/^\/+|\/+$/g, ''),
    blobEndpoint,
  }
}

/** The blob name for a file name (Reel Studio's folder applied). */
export function azureBlobName(cfg: Pick<AzureConfig, 'prefix'>, name: string): string {
  return cfg.prefix ? `${cfg.prefix}/${name}` : name
}

/** Only files Reel Studio made: in its folder, named reel-studio-…, no deeper folders. */
export function isOurs(cfg: Pick<AzureConfig, 'prefix'>, blob: string): boolean {
  const folder = cfg.prefix ? `${cfg.prefix}/` : ''
  if (!blob.startsWith(folder)) return false
  const rest = blob.slice(folder.length)
  return rest.startsWith('reel-studio-') && !rest.includes('/')
}

const encodePath = (name: string) => name.split('/').map(encodeURIComponent).join('/')
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

function blobUrl(cfg: AzureConfig, blob: string): string {
  return `${cfg.blobEndpoint}/${encodeURIComponent(cfg.container)}/${encodePath(blob)}`
}

/**
 * A service SAS query string (version 2022-11-02 string-to-sign). `blob` set: for that blob (sr=b);
 * unset: for the container (sr=c). Starts 5 minutes early to absorb clock skew.
 */
export function serviceSas(
  cfg: AzureConfig,
  args: { permissions: string; expiresSeconds: number; blob?: string; now?: Date },
): string {
  const now = args.now ?? new Date()
  const st = iso(new Date(now.getTime() - 5 * 60_000))
  const se = iso(new Date(now.getTime() + args.expiresSeconds * 1000))
  const resource = `/blob/${cfg.accountName}/${cfg.container}${args.blob ? `/${args.blob}` : ''}`
  const sr = args.blob ? 'b' : 'c'
  const spr = cfg.blobEndpoint.startsWith('https:') ? 'https' : 'https,http'
  const toSign = [
    args.permissions,
    st,
    se,
    resource,
    '', // signed identifier
    '', // signed IP
    spr,
    AZURE_VERSION,
    sr,
    '', // snapshot time
    '', // encryption scope
    '', // rscc
    '', // rscd
    '', // rsce
    '', // rscl
    '', // rsct
  ].join('\n')
  const sig = createHmac('sha256', Buffer.from(cfg.accountKey, 'base64'))
    .update(toSign, 'utf8')
    .digest('base64')
  return new URLSearchParams({ sv: AZURE_VERSION, st, se, sr, sp: args.permissions, spr, sig }).toString()
}

/** A read-only link to one blob: what Instagram fetches. */
export function azureReadUrl(cfg: AzureConfig, blob: string, expiresSeconds: number, now?: Date): string {
  return `${blobUrl(cfg, blob)}?${serviceSas(cfg, { permissions: 'r', expiresSeconds, blob, now })}`
}

async function check(res: Response, what: string): Promise<void> {
  if (res.ok) return
  const body = await res.text().catch(() => '')
  const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? res.headers.get('x-ms-error-code') ?? undefined
  const message = /<Message>([^<\n]+)/.exec(body)?.[1]
  // Same error type as Meta's, so the publisher's retry rules apply: 5xx retried, 4xx reported at once.
  throw new FacebookApiError(
    `Azure storage ${what} failed: HTTP ${res.status}${code ? ` ${code}` : ''}${message ? ` (${message})` : ''}`,
    { httpStatus: res.status },
  )
}

/** Uploads a local file (streamed, one request) and returns the read-only link Instagram fetches. */
export async function azurePutFile(
  cfg: AzureConfig,
  blob: string,
  filePath: string,
  deps: StorageDeps = {},
  urlLifetimeSeconds = 24 * 3600,
): Promise<StoredObject> {
  const size = (await stat(filePath)).size
  const now = deps.now?.() ?? new Date()
  const sas = serviceSas(cfg, { permissions: 'cw', expiresSeconds: 3600, blob, now })
  const body = Readable.toWeb(createReadStream(filePath)) as unknown as RequestInit['body']
  const res = await sendFile(deps, `${blobUrl(cfg, blob)}?${sas}`, {
    method: 'PUT',
    headers: {
      'x-ms-blob-type': 'BlockBlob',
      'x-ms-version': AZURE_VERSION,
      'content-type': 'video/mp4',
      'content-length': String(size),
    },
    body,
    // Node's fetch needs this for a streamed body.
    duplex: 'half',
    signal: AbortSignal.timeout(30 * 60_000),
  } as RequestInit)
  await check(res, 'upload')
  return { key: blob, url: azureReadUrl(cfg, blob, urlLifetimeSeconds, now) }
}

async function putText(cfg: AzureConfig, blob: string, text: string, deps: StorageDeps): Promise<void> {
  const sas = serviceSas(cfg, { permissions: 'cw', expiresSeconds: 600, blob, now: deps.now?.() })
  const res = await (deps.fetch ?? fetch)(`${blobUrl(cfg, blob)}?${sas}`, {
    method: 'PUT',
    headers: { 'x-ms-blob-type': 'BlockBlob', 'x-ms-version': AZURE_VERSION, 'content-type': 'text/plain' },
    body: text,
    signal: AbortSignal.timeout(60_000),
  })
  await check(res, 'upload')
}

/** Deletes one of Reel Studio's files; refuses anything else. A missing file is fine. */
export async function azureDelete(cfg: AzureConfig, blob: string, deps: StorageDeps = {}): Promise<void> {
  if (!isOurs(cfg, blob)) throw new Error(`Not a Reel Studio file, left alone: ${blob}`)
  const sas = serviceSas(cfg, { permissions: 'd', expiresSeconds: 600, blob, now: deps.now?.() })
  const res = await (deps.fetch ?? fetch)(`${blobUrl(cfg, blob)}?${sas}`, {
    method: 'DELETE',
    headers: { 'x-ms-version': AZURE_VERSION },
    signal: AbortSignal.timeout(60_000),
  })
  if (res.status === 404) return
  await check(res, 'delete')
}

export interface AzureBlobInfo {
  name: string
  size: number
  lastModified: Date
}

const xmlText = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** Reel Studio's files in the container (its folder only, filtered by isOurs). */
export async function azureListOurs(cfg: AzureConfig, deps: StorageDeps = {}): Promise<AzureBlobInfo[]> {
  const out: AzureBlobInfo[] = []
  let marker = ''
  do {
    const sas = serviceSas(cfg, { permissions: 'l', expiresSeconds: 600, now: deps.now?.() })
    const query = new URLSearchParams({ restype: 'container', comp: 'list', maxresults: '1000' })
    if (cfg.prefix) query.set('prefix', `${cfg.prefix}/`)
    if (marker) query.set('marker', marker)
    const res = await (deps.fetch ?? fetch)(
      `${cfg.blobEndpoint}/${encodeURIComponent(cfg.container)}?${query.toString()}&${sas}`,
      { headers: { 'x-ms-version': AZURE_VERSION }, signal: AbortSignal.timeout(60_000) },
    )
    await check(res, 'listing')
    const xml = await res.text()
    for (const [, body] of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
      const name = xmlText(/<Name>([^<]*)<\/Name>/.exec(body!)?.[1] ?? '')
      if (!isOurs(cfg, name)) continue
      out.push({
        name,
        size: Number(/<Content-Length>(\d+)<\/Content-Length>/.exec(body!)?.[1] ?? 0),
        lastModified: new Date(/<Last-Modified>([^<]+)<\/Last-Modified>/.exec(body!)?.[1] ?? 0),
      })
    }
    marker = xmlText(/<NextMarker>([^<]*)<\/NextMarker>/.exec(xml)?.[1] ?? '')
  } while (marker)
  return out
}

/**
 * Deletes Reel Studio's files older than `maxAgeMs`, except names in `keep` (posts Instagram may still be
 * fetching). The backstop for copies a cancelled post or a failed delete left behind.
 */
export async function azureSweep(
  cfg: AzureConfig,
  opts: { maxAgeMs: number; keep?: ReadonlySet<string> },
  deps: StorageDeps = {},
): Promise<{ removed: number; bytes: number }> {
  const now = (deps.now?.() ?? new Date()).getTime()
  let removed = 0
  let bytes = 0
  for (const blob of await azureListOurs(cfg, deps)) {
    if (opts.keep?.has(blob.name)) continue
    if (now - blob.lastModified.getTime() < opts.maxAgeMs) continue
    await azureDelete(cfg, blob.name, deps)
    removed++
    bytes += blob.size
  }
  return { removed, bytes }
}

/**
 * Proves the whole path works before Instagram depends on it: upload a small file, fetch it back through
 * a read-only link (anonymously, as Instagram does), then delete it.
 */
export async function testAzure(cfg: AzureConfig, deps: StorageDeps = {}): Promise<{ url: string }> {
  const blob = azureBlobName(cfg, `reel-studio-test-${Date.now()}.txt`)
  await putText(cfg, blob, 'Reel Studio storage test', deps)
  try {
    const url = azureReadUrl(cfg, blob, 600, deps.now?.())
    const res = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok)
      throw new Error(
        `The file was uploaded but can't be downloaded from its link (HTTP ${res.status}); Instagram could not fetch it either.`,
      )
    if ((await res.text()) !== 'Reel Studio storage test')
      throw new Error('The link returned something else.')
    return { url: url.split('?')[0]! }
  } finally {
    await azureDelete(cfg, blob, deps).catch(() => undefined)
  }
}
