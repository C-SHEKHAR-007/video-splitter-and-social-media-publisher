import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import Database from 'better-sqlite3'
import { count } from 'drizzle-orm'
import { PUBLISHING_SETTING_KEYS, type ReelCliImportPreview } from '@shared/publishing'
import { validateSettings } from '../core/config/env.js'
import { openDatabase } from '../core/db/client.js'
import { videos } from '../core/db/schema.js'
import { getAppState, setAppState } from '../core/db/app-state.js'
import { savePageLogin } from '../core/facebook/login-service.js'
import { readReelCliSecret, type TokenKey } from '../core/facebook/token-store.js'
import { verifyPageToken } from '../core/facebook/verify-service.js'
import { UserError } from '../core/utils/errors.js'
import type { Publisher } from './context.js'
import type { JobContext } from './jobs.js'
import { backupNow } from './tasks.js'

/** Tables brought over, in an order that keeps foreign keys valid. */
const TABLES = ['videos', 'publish_attempts', 'platform_posts', 'app_state'] as const

/** Reads one of reel-cli's secrets; injectable so tests never touch the real keychain. */
export type SecretReader = (key: TokenKey) => string | undefined

interface ReelCliWorkspace {
  root: string
  db: string
  env: Record<string, string>
}

/** A reel-cli project folder or its workspace folder. Nothing in it is ever written. */
export function findReelCliWorkspace(path: string): ReelCliWorkspace {
  for (const root of [path, join(path, 'workspace')]) {
    const envFile = join(root, '.env')
    const env = existsSync(envFile) ? parseDotenv(readFileSync(envFile, 'utf8')) : {}
    const dbUrl = env.DATABASE_URL ?? './data/reels.db'
    const db = dbUrl.startsWith('/') ? dbUrl : join(root, dbUrl)
    if (existsSync(db)) return { root, db, env }
  }
  throw new UserError(`No reel-cli workspace found in ${path} (expected data/reels.db).`)
}

/** Minimal .env reader: KEY=value lines, optional quotes, # comments. */
export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m?.[1]) continue
    let value = m[2] ?? ''
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1)
    else value = value.replace(/\s+#.*$/, '')
    out[m[1]] = value
  }
  return out
}

/** reel-cli's worker holds data/worker.lock (its pid) while it runs. */
export function reelCliWorkerPid(root: string): number | null {
  const lock = join(root, 'data', 'worker.lock')
  if (!existsSync(lock)) return null
  const pid = Number(readFileSync(lock, 'utf8').trim())
  if (!Number.isInteger(pid) || pid <= 0) return null
  try {
    process.kill(pid, 0)
    return pid
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM' ? pid : null
  }
}

/** Copies reel-cli's database (and its WAL) to a temp folder: the original is only read. */
async function copyDb(ws: ReelCliWorkspace): Promise<{ file: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'reel-import-'))
  const file = join(dir, 'reels.db')
  await copyFile(ws.db, file)
  for (const suffix of ['-wal', '-shm'])
    if (existsSync(ws.db + suffix)) await copyFile(ws.db + suffix, file + suffix)
  return { file, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

function readSecretFile(root: string, key: TokenKey): string | undefined {
  const file = join(root, 'data', 'credentials.json')
  if (!existsSync(file)) return undefined
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)[key]
  } catch {
    return undefined
  }
}

export async function previewReelCliImport(
  pub: Publisher,
  path: string,
  readSecret: SecretReader = readReelCliSecret,
): Promise<ReelCliImportPreview> {
  const empty: ReelCliImportPreview = {
    path,
    ok: false,
    problem: null,
    videos: 0,
    published: 0,
    instagramPosts: 0,
    pageName: null,
    hasToken: false,
    workerRunning: false,
    settings: [],
  }
  let ws: ReelCliWorkspace
  try {
    ws = findReelCliWorkspace(path)
  } catch (err) {
    return { ...empty, problem: (err as Error).message }
  }
  const copy = await copyDb(ws)
  try {
    const db = new Database(copy.file, { readonly: true })
    try {
      const one = (sql: string) => (db.prepare(sql).get() as { n: number } | undefined)?.n ?? 0
      const state = (key: string) =>
        (db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as { value: string } | undefined)
          ?.value
      const hasPosts = Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='platform_posts'").get(),
      )
      const pageId = state('page_id')
      const token = pageId
        ? (readSecret(`page:${pageId}`) ?? readSecretFile(ws.root, `page:${pageId}`))
        : undefined
      const workerPid = reelCliWorkerPid(ws.root)
      const existing = pub.db.select({ n: count() }).from(videos).get()?.n ?? 0
      return {
        path: ws.root,
        ok: existing === 0 && workerPid === null,
        problem:
          workerPid !== null
            ? `reel-cli's worker is running (pid ${workerPid}). Stop it first, so the two never post at the same time.`
            : existing
              ? `The publishing library already has ${existing} video(s); the import needs an empty library.`
              : null,
        videos: one('SELECT count(*) AS n FROM videos'),
        published: one("SELECT count(*) AS n FROM videos WHERE state = 'PUBLISHED'"),
        instagramPosts: hasPosts ? one('SELECT count(*) AS n FROM platform_posts') : 0,
        pageName: state('page_name') ?? null,
        hasToken: Boolean(token),
        workerRunning: workerPid !== null,
        settings: [
          ...PUBLISHING_SETTING_KEYS.filter((k) => ws.env[k]?.trim()),
          ...(ws.env.FACEBOOK_APP_SECRET ? ['FACEBOOK_APP_SECRET'] : []),
        ],
      }
    } finally {
      db.close()
    }
  } finally {
    await copy.cleanup()
  }
}

/**
 * The one-time move from reel-cli: its database (copied, upgraded to the app's schema), settings,
 * app secret, Page token and page profile. reel-cli's workspace is never changed. The scheduler stays
 * paused until you confirm the switch.
 */
export async function importFromReelCli(
  pub: Publisher,
  ctx: JobContext,
  opts: { path: string; copyVideos: boolean; readSecret?: SecretReader },
): Promise<{ videos: number; instagramPosts: number; copied: number; settings: number; token: boolean }> {
  const readSecret = opts.readSecret ?? readReelCliSecret
  const ws = findReelCliWorkspace(opts.path)
  const pid = reelCliWorkerPid(ws.root)
  if (pid !== null) throw new UserError(`reel-cli's worker is running (pid ${pid}). Stop it first.`)
  const existing = pub.db.select({ n: count() }).from(videos).get()?.n ?? 0
  if (existing)
    throw new UserError(
      `The publishing library already has ${existing} video(s); the import needs an empty library.`,
    )

  ctx.progress({ done: 0, total: 5, phase: 'Backing up' })
  await backupNow(pub, 'before-import')

  ctx.progress({ done: 1, total: 5, phase: 'Copying the database' })
  const copy = await copyDb(ws)
  let imported = { videos: 0, posts: 0 }
  try {
    // Upgrade the copy to the app's schema (reel-cli's four migrations + the app's).
    openDatabase(copy.file).close()
    const sqlite = pub.handle.sqlite
    sqlite.prepare('ATTACH DATABASE ? AS src').run(copy.file)
    try {
      sqlite.transaction(() => {
        for (const table of TABLES) {
          const cols = (
            sqlite.prepare(`PRAGMA src.table_info(${table})`).all() as Array<{ name: string }>
          ).map((c) => `"${c.name}"`)
          if (!cols.length) continue
          const list = cols.join(', ')
          sqlite
            .prepare(`INSERT OR REPLACE INTO main.${table} (${list}) SELECT ${list} FROM src.${table}`)
            .run()
        }
      })()
      imported = {
        videos: (sqlite.prepare('SELECT count(*) AS n FROM main.videos').get() as { n: number }).n,
        posts: (sqlite.prepare('SELECT count(*) AS n FROM main.platform_posts').get() as { n: number }).n,
      }
    } finally {
      sqlite.prepare('DETACH DATABASE src').run()
    }
  } finally {
    await copy.cleanup()
  }
  ctx.log('info', `Imported ${imported.videos} video(s) and ${imported.posts} Instagram post(s)`)

  let copied = 0
  if (opts.copyVideos) {
    ctx.progress({ done: 2, total: 5, phase: 'Copying videos' })
    const library = join(pub.opts.workspaceRoot, 'library')
    await mkdir(library, { recursive: true })
    const rows = pub.db.select().from(videos).all()
    for (const [i, v] of rows.entries()) {
      if (ctx.signal.aborted) break
      ctx.progress({ done: i, total: rows.length, phase: 'Copying videos', current: v.filename })
      if (!existsSync(v.filePath)) continue
      const target = join(
        library,
        `${v.id}-${basename(v.filePath, extname(v.filePath))}${extname(v.filePath)}`,
      )
      await copyFile(v.filePath, target)
      pub.handle.sqlite.prepare('UPDATE videos SET file_path = ? WHERE id = ?').run(target, v.id)
      copied += 1
    }
  }

  ctx.progress({ done: 3, total: 5, phase: 'Settings' })
  const values = Object.fromEntries(
    PUBLISHING_SETTING_KEYS.flatMap((k) => (ws.env[k]?.trim() ? [[k, ws.env[k] as string]] : [])),
  )
  const good: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    const problems = validateSettings({ [k]: v })
    if (problems.length) ctx.log('warn', `Setting ${k} not imported: ${problems.join('; ')}`)
    else good[k] = v
  }
  pub.settings.importValues(good)
  if (ws.env.FACEBOOK_APP_SECRET?.trim()) pub.store.set('app-secret', ws.env.FACEBOOK_APP_SECRET.trim())
  const profile = join(ws.root, 'config', 'page-profile.yaml')
  if (existsSync(profile)) pub.settings.set('app.pageProfile', await readFile(profile, 'utf8'))

  ctx.progress({ done: 4, total: 5, phase: 'Page connection' })
  const pageId = (
    pub.handle.sqlite.prepare("SELECT value FROM app_state WHERE key = 'page_id'").get() as
      { value: string } | undefined
  )?.value
  let token = false
  if (pageId) {
    const pageToken = readSecret(`page:${pageId}`) ?? readSecretFile(ws.root, `page:${pageId}`)
    if (pageToken) {
      pub.store.set(`page:${pageId}`, pageToken)
      token = true
    } else ctx.log('warn', 'No Page token found in reel-cli’s keychain; Connect with Facebook in Accounts.')
    const user = readSecret('user') ?? readSecretFile(ws.root, 'user')
    if (user) pub.store.set('user', user)
  }

  pub.settings.set('app.reelCliPath', ws.root)
  pub.settings.set('app.importedFromReelCli', pub.now().toISOString())
  // The switch-over is yours to confirm: the scheduler starts paused.
  pub.settings.set('app.schedulerPaused', 'true')
  pub.audit('import', 'reel-cli-import', `Imported ${imported.videos} video(s) from reel-cli (${ws.root})`)
  ctx.progress({ done: 5, total: 5 })
  pub.emit({ type: 'settings' })
  pub.videosChanged([])
  return {
    videos: imported.videos,
    instagramPosts: imported.posts,
    copied,
    settings: Object.keys(good).length,
    token,
  }
}

/**
 * Connects the Page reel-cli is connected to, without importing anything else: reads its Page id and
 * token (keychain, or its credentials file), checks the token with Facebook, and saves it. The
 * Instagram account reel-cli linked through that Page comes along. reel-cli is never changed.
 */
export async function adoptReelCliPage(
  pub: Publisher,
  path: string,
  readSecret: SecretReader = readReelCliSecret,
): Promise<{ pageName: string }> {
  const ws = findReelCliWorkspace(path)
  const copy = await copyDb(ws)
  let state: Record<string, string>
  try {
    const db = new Database(copy.file, { readonly: true })
    try {
      state = Object.fromEntries(
        (db.prepare('SELECT key, value FROM app_state').all() as Array<{ key: string; value: string }>).map(
          (r) => [r.key, r.value],
        ),
      )
    } finally {
      db.close()
    }
  } finally {
    await copy.cleanup()
  }
  const pageId = state['page_id'] ?? ws.env.FACEBOOK_PAGE_ID?.trim()
  if (!pageId) throw new UserError('reel-cli is not connected to a Page.')
  const token =
    readSecret(`page:${pageId}`) ??
    readSecretFile(ws.root, `page:${pageId}`) ??
    ws.env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim()
  if (!token) throw new UserError('reel-cli’s Page token was not found (keychain or credentials file).')
  // reel-cli uses the same Meta app: take its ID and secret if Reel Studio has none yet.
  const c = pub.config().facebook
  if (!c.appId && ws.env.FACEBOOK_APP_ID?.trim())
    pub.settings.importValues({ FACEBOOK_APP_ID: ws.env.FACEBOOK_APP_ID.trim() })
  if (!c.appSecret && ws.env.FACEBOOK_APP_SECRET?.trim())
    pub.store.set('app-secret', ws.env.FACEBOOK_APP_SECRET.trim())
  const pageName = state['page_name'] ?? `Page ${pageId}`
  const report = await verifyPageToken(pub.client(), pub.appCredentials(), {
    pageId,
    pageName,
    token,
    source: pub.store.kind,
  })
  if (!report.ok)
    throw new UserError(`reel-cli’s Page token doesn’t work any more: ${report.problems.join('; ')}`)
  savePageLogin(pub.db, pub.store, {
    id: pageId,
    name: pageName,
    access_token: token,
    tasks: ['CREATE_CONTENT'],
  })
  const user = readSecret('user') ?? readSecretFile(ws.root, 'user')
  if (user) pub.store.set('user', user)
  if (state['instagram_user_id'] && !getAppState(pub.db, 'instagram_user_id')) {
    setAppState(pub.db, 'instagram_user_id', state['instagram_user_id'])
    if (state['instagram_username']) setAppState(pub.db, 'instagram_username', state['instagram_username'])
    setAppState(pub.db, 'instagram_login', 'page')
  }
  return { pageName }
}
