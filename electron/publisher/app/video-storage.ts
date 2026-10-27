import type { InstagramStorageView, StorageProvider } from '@shared/publishing'
import {
  azureBlobName,
  azureDelete,
  azureListOurs,
  azurePutFile,
  azureSweep,
  parseConnectionString,
  testAzure,
  type AzureConfig,
} from '../core/hosting/azure.js'
import { deleteObject, objectKey, putFile, testStorage, type StorageConfig } from '../core/hosting/s3.js'
import type { InstagramDeps } from '../core/instagram/publisher.js'
import type { Publisher } from './context.js'

/*
 * The person's own video storage: Instagram fetches Reels from it by a temporary link. Direct login needs
 * it for every Reel; with the Page-linked login it carries Reels over 90 s (bytes uploaded straight to
 * Instagram stop there). Two kinds: S3-compatible (S3, R2, B2, …) or Azure Blob Storage. Settings in the
 * database, secrets (S3 secret key, Azure connection string) in the keychain.
 */

export const STORAGE_KEYS = [
  'storage.provider',
  'storage.endpoint',
  'storage.region',
  'storage.bucket',
  'storage.prefix',
  'storage.publicBaseUrl',
  'storage.accessKeyId',
  'storage.virtualHosted',
  'storage.azure.container',
] as const
type StorageKey = (typeof STORAGE_KEYS)[number]

const DEFAULT_PREFIX = 'reel-studio'
/** Reel Studio's files older than this are left over (Instagram containers expire after 24 h). */
export const SWEEP_AGE_MS = 24 * 3600_000
const SWEEP_EVERY_MS = 3600_000

export type VideoStorage = NonNullable<InstagramDeps['hosting']> & {
  provider: StorageProvider
  test: () => Promise<{ url: string }>
  /** Deletes Reel Studio's leftovers older than `maxAgeMs` (Azure; S3/R2 use a lifecycle rule). */
  sweep?: (maxAgeMs: number) => Promise<{ removed: number; bytes: number }>
  /** Reel Studio's files held there now (Azure). */
  held?: () => Promise<{ count: number; bytes: number }>
}

export function storageProvider(pub: Publisher): StorageProvider {
  return pub.settings.get('storage.provider') === 'azure' ? 'azure' : 's3'
}

const setting = (pub: Publisher, k: StorageKey) => pub.settings.get(k)?.trim() || undefined

/** S3-compatible settings, when complete. */
export function storageConfig(pub: Publisher): StorageConfig | undefined {
  const endpoint = setting(pub, 'storage.endpoint')
  const bucket = setting(pub, 'storage.bucket')
  const accessKeyId = setting(pub, 'storage.accessKeyId')
  const secretAccessKey = safe(() => pub.store.get('storage-secret-key'))
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return undefined
  return {
    endpoint,
    region: setting(pub, 'storage.region') ?? 'auto',
    bucket,
    accessKeyId,
    secretAccessKey,
    prefix: setting(pub, 'storage.prefix') ?? DEFAULT_PREFIX,
    publicBaseUrl: setting(pub, 'storage.publicBaseUrl'),
    virtualHosted: setting(pub, 'storage.virtualHosted') === 'true',
  }
}

/** Azure settings, when complete and the connection string parses. */
export function azureConfig(pub: Publisher): AzureConfig | undefined {
  const conn = safe(() => pub.store.get('storage-azure-connection'))
  const container = setting(pub, 'storage.azure.container')
  if (!conn || !container) return undefined
  return safe(() => parseConnectionString(conn, container, setting(pub, 'storage.prefix') ?? DEFAULT_PREFIX))
}

/** The storage to use, or undefined when it isn't set up. */
export function videoStorage(pub: Publisher): VideoStorage | undefined {
  const deps = { fetch: pub.opts.fetch, now: pub.now }
  if (storageProvider(pub) === 'azure') {
    const cfg = azureConfig(pub)
    if (!cfg) return undefined
    return {
      provider: 'azure',
      upload: (filePath, name) => azurePutFile(cfg, azureBlobName(cfg, name), filePath, deps),
      remove: (key) => azureDelete(cfg, key, deps),
      keyFor: (name) => azureBlobName(cfg, name),
      test: () => testAzure(cfg, deps),
      sweep: (maxAgeMs) => azureSweep(cfg, { maxAgeMs }, deps),
      held: async () => {
        const blobs = await azureListOurs(cfg, deps)
        return { count: blobs.length, bytes: blobs.reduce((n, b) => n + b.size, 0) }
      },
    }
  }
  const cfg = storageConfig(pub)
  if (!cfg) return undefined
  return {
    provider: 's3',
    upload: (filePath, name) => putFile(cfg, objectKey(cfg, name), filePath, { fetch: pub.opts.fetch }),
    remove: (key) => deleteObject(cfg, key, { fetch: pub.opts.fetch }),
    keyFor: (name) => objectKey(cfg, name),
    test: () => testStorage(cfg, { fetch: pub.opts.fetch }),
  }
}

export function storageView(pub: Publisher): InstagramStorageView {
  const s = (k: StorageKey) => pub.settings.get(k) ?? ''
  const conn = safe(() => pub.store.get('storage-azure-connection'))
  return {
    provider: storageProvider(pub),
    endpoint: s('storage.endpoint'),
    region: s('storage.region'),
    bucket: s('storage.bucket'),
    prefix: s('storage.prefix'),
    publicBaseUrl: s('storage.publicBaseUrl'),
    accessKeyId: s('storage.accessKeyId'),
    virtualHosted: s('storage.virtualHosted') === 'true',
    secretSet: Boolean(safe(() => pub.store.get('storage-secret-key'))),
    azureContainer: s('storage.azure.container'),
    // The account name only (not secret): shows which account the saved string points at.
    azureAccount: conn ? (safe(() => parseConnectionString(conn, 'x').accountName) ?? null) : null,
    azureConnectionSet: Boolean(conn),
    ready: Boolean(videoStorage(pub)),
  }
}

export interface StoragePatch {
  provider?: StorageProvider
  endpoint?: string
  region?: string
  bucket?: string
  prefix?: string
  publicBaseUrl?: string
  accessKeyId?: string
  virtualHosted?: boolean
  secretAccessKey?: string
  azureConnectionString?: string
  azureContainer?: string
}

/** Validates and saves storage settings; returns the problems (nothing saved when there are any). */
export function saveStorageSettings(pub: Publisher, st: StoragePatch): string[] {
  const problems: string[] = []
  for (const [k, v] of [
    ['endpoint', st.endpoint],
    ['publicBaseUrl', st.publicBaseUrl],
  ] as const)
    if (v?.trim() && !/^https:\/\/[^\s/]+/.test(v.trim()))
      problems.push(
        `${k === 'endpoint' ? 'The storage endpoint' : 'The public URL'} must start with https://`,
      )
  if (st.azureConnectionString?.trim()) {
    try {
      parseConnectionString(st.azureConnectionString, st.azureContainer?.trim() || 'check')
    } catch (err) {
      problems.push((err as Error).message)
    }
  }
  if (
    st.azureContainer?.trim() &&
    !/^[a-z0-9](?!.*--)[a-z0-9-]{1,61}[a-z0-9]$/.test(st.azureContainer.trim())
  )
    problems.push('An Azure container name is 3–63 lower-case letters, digits and single hyphens.')
  if (problems.length) return problems

  const map: Partial<Record<StorageKey, string | undefined>> = {
    'storage.provider': st.provider,
    'storage.endpoint': st.endpoint,
    'storage.region': st.region,
    'storage.bucket': st.bucket,
    'storage.prefix': st.prefix,
    'storage.publicBaseUrl': st.publicBaseUrl,
    'storage.accessKeyId': st.accessKeyId,
    'storage.virtualHosted': st.virtualHosted === undefined ? undefined : String(st.virtualHosted),
    'storage.azure.container': st.azureContainer,
  }
  for (const [k, v] of Object.entries(map))
    if (v !== undefined) pub.settings.set(k as StorageKey, v.trim() || null)
  for (const [key, value] of [
    ['storage-secret-key', st.secretAccessKey],
    ['storage-azure-connection', st.azureConnectionString],
  ] as const) {
    if (value === undefined) continue
    if (value.trim()) pub.store.set(key, value.trim())
    else pub.store.delete(key)
  }
  return []
}

export async function checkStorage(
  pub: Publisher,
): Promise<{ ok: boolean; url: string | null; error: string | null }> {
  const storage = videoStorage(pub)
  if (!storage)
    return {
      ok: false,
      url: null,
      error:
        storageProvider(pub) === 'azure'
          ? 'Paste the connection string and give the container first.'
          : 'Fill in the endpoint, bucket, access key and secret first.',
    }
  try {
    const { url } = await storage.test()
    return { ok: true, url, error: null }
  } catch (err) {
    return { ok: false, url: null, error: (err as Error).message }
  }
}

/** What Reel Studio holds in the storage now, and (when `clean`) removes leftovers over an hour old. */
export async function storageUsage(
  pub: Publisher,
  clean: boolean,
): Promise<{ count: number; bytes: number; removed: number; error: string | null }> {
  const storage = videoStorage(pub)
  if (!storage?.held) return { count: 0, bytes: 0, removed: 0, error: null }
  try {
    const removed = clean && storage.sweep ? (await storage.sweep(3600_000)).removed : 0
    return { ...(await storage.held()), removed, error: null }
  } catch (err) {
    return { count: 0, bytes: 0, removed: 0, error: (err as Error).message }
  }
}

/**
 * The backstop for copies a cancelled post or a failed delete left behind: at most hourly, removes
 * Reel Studio's files older than a day. Only its own folder and names (see core/hosting/azure.ts).
 */
export async function sweepStorageIfDue(pub: Publisher): Promise<void> {
  const storage = videoStorage(pub)
  if (!storage?.sweep) return
  const now = pub.now().getTime()
  const last = Date.parse(pub.settings.get('app.lastStorageSweep') ?? '') || 0
  if (now - last < SWEEP_EVERY_MS) return
  pub.settings.set('app.lastStorageSweep', pub.now().toISOString())
  try {
    const { removed, bytes } = await storage.sweep(SWEEP_AGE_MS)
    if (removed)
      pub.logger.info(
        { op: 'storage-sweep', removed, bytes },
        `removed ${removed} leftover video(s) from the storage`,
      )
  } catch (err) {
    pub.logger.warn({ op: 'storage-sweep', err: (err as Error).message }, 'could not sweep the storage')
  }
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}
