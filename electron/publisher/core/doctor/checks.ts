import { count } from 'drizzle-orm'
import { execa } from 'execa'
import type { AppConfig } from '../config/env.js'
import { getAppState, isPublishingPaused } from '../db/app-state.js'
import { appliedMigrationCount, type DbHandle } from '../db/client.js'
import { videos } from '../db/schema.js'
import { resolvePageCredentials } from '../facebook/credentials.js'
import type { TokenStore } from '../facebook/token-store.js'

export type CheckStatus = 'ok' | 'warn' | 'fail'

export interface CheckResult {
  name: string
  status: CheckStatus
  detail: string
}

export type RunCommand = (cmd: string, args: string[]) => Promise<string>

export interface HealthDeps {
  config: AppConfig
  handle: DbHandle
  tokenStore: TokenStore
  /** ffmpeg and ffprobe the app uses (Reel Studio's configured binaries). */
  ffmpeg: string
  ffprobe: string
  run?: RunCommand
}

const defaultRun: RunCommand = async (cmd, args) => (await execa(cmd, args, { timeout: 10_000 })).stdout

/** Settings → Health: what publishing needs, each with what to do about it. */
export async function runChecks(deps: HealthDeps): Promise<CheckResult[]> {
  const run = deps.run ?? defaultRun
  return [
    await checkBinary(run, 'ffprobe', deps.ffprobe),
    await checkBinary(run, 'ffmpeg', deps.ffmpeg),
    checkDatabase(deps.handle),
    checkKeychain(deps.tokenStore),
    checkFacebook(deps.config, deps.handle, deps.tokenStore),
    checkInstagram(deps.handle),
  ]
}

async function checkBinary(run: RunCommand, name: string, path: string): Promise<CheckResult> {
  try {
    const out = await run(path, ['-version'])
    return {
      name,
      status: 'ok',
      detail: (out.split('\n')[0] ?? 'found').replace(/\s+Copyright.*$/, '').trim(),
    }
  } catch {
    return { name, status: 'fail', detail: `not found at ${path}; install ffmpeg (sudo apt install ffmpeg)` }
  }
}

function checkDatabase(handle: DbHandle): CheckResult {
  try {
    const total = handle.db.select({ n: count() }).from(videos).get()?.n ?? 0
    const migrations = appliedMigrationCount(handle.sqlite)
    if (isPublishingPaused(handle.db)) {
      const reason = getAppState(handle.db, 'paused_reason') ?? 'unknown reason'
      return {
        name: 'database',
        status: 'warn',
        detail: `publishing PAUSED (${reason}); review, then Resume publishing`,
      }
    }
    return { name: 'database', status: 'ok', detail: `${total} video(s), ${migrations} migration(s)` }
  } catch (err) {
    return { name: 'database', status: 'fail', detail: (err as Error).message }
  }
}

function checkKeychain(store: TokenStore): CheckResult {
  if (store.locked?.())
    return {
      name: 'keychain',
      status: 'fail',
      detail: 'the system keyring is locked or not ready; unlock it (it is tried again by itself)',
    }
  if (store.kind === 'keychain')
    return { name: 'keychain', status: 'ok', detail: 'tokens kept in the system keyring' }
  if (store.kind === 'file') {
    return {
      name: 'keychain',
      status: 'warn',
      detail: 'no system keyring found; tokens kept in a private file instead (install gnome-keyring)',
    }
  }
  return { name: 'keychain', status: 'ok', detail: 'in memory (test mode)' }
}

function checkFacebook(config: AppConfig, handle: DbHandle, store: TokenStore): CheckResult {
  const fb = config.facebook
  const warn = (detail: string): CheckResult => ({ name: 'facebook', status: 'warn', detail })
  if (!fb.appId || !fb.appSecret) return warn('Meta app ID and secret not set (Settings → Publishing)')
  const creds = resolvePageCredentials(config, handle.db, store)
  if (!creds) return warn('no Page connected (Facebook screen → Connect with Facebook)')
  const checked = getAppState(handle.db, 'token_checked_at')
  return {
    name: 'facebook',
    status: 'ok',
    detail: `Page ${creds.pageName ? `"${creds.pageName}" ` : ''}(${creds.pageId}); ${
      checked ? `last verified ${checked.slice(0, 10)}` : 'not verified yet (Facebook screen → Verify)'
    }`,
  }
}

/** Informational only: Instagram is optional. */
function checkInstagram(handle: DbHandle): CheckResult {
  const id = getAppState(handle.db, 'instagram_user_id')
  if (!id)
    return { name: 'instagram', status: 'ok', detail: 'not connected (optional: Instagram screen → Connect)' }
  const user = getAppState(handle.db, 'instagram_username')
  if (getAppState(handle.db, 'instagram_paused') === 'true') {
    return {
      name: 'instagram',
      status: 'warn',
      detail: `${user ? `@${user}` : id} PAUSED (Instagram → Resume publishing)`,
    }
  }
  return { name: 'instagram', status: 'ok', detail: `${user ? `@${user} ` : ''}(${id})` }
}
