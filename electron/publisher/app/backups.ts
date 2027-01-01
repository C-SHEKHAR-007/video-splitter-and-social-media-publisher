import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import Database from 'better-sqlite3'
import {
  PUBLISHING_SETTING_KEYS,
  type BackupKind,
  type BackupView,
  type RestoreView,
} from '@shared/publishing'
import type { PublishingPaths } from '../core/config/paths.js'
import { MIGRATIONS, migrate } from '../core/db/migrations.js'
import { POST_SUBMITTED_STATES } from '../core/domain/platforms.js'
import { SUBMITTED_STATES } from '../core/domain/states.js'
import { UserError } from '../core/utils/errors.js'

/*
 * Backups of the publishing database, and restoring one (PLAN rev 19).
 *
 * A restore brings back the library (videos, captions, plans), caption templates, hashtag sets, series
 * settings and posting settings. It keeps, as they are now: the connections (Meta app, Page,
 * Instagram, storage, pauses), the history (jobs, activity, analytics; re-pointed at the restored
 * videos by file hash) and every post already sent to Meta, so nothing is ever posted twice. It is
 * built in a copy and swapped in only when complete; a "before restore" copy is kept.
 */

export const BACKUP_NAME = /^publishing-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-([a-z-]+)\.db$/
/** Nightly and manual copies kept; copies made before a restore or an import kept. */
const KEEP_REGULAR = 7
const KEEP_SAFETY = 3

export function backupKind(name: string): BackupKind {
  const label = BACKUP_NAME.exec(name)?.[2]
  return label === 'nightly' || label === 'manual' || label === 'before-restore' || label === 'before-import'
    ? label
    : 'other'
}

/** When the backup was made: from its name, else the file's time. */
function backupAt(name: string, file: string): string {
  const stamp = BACKUP_NAME.exec(name)?.[1]
  if (stamp) {
    const iso = stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z')
    if (!Number.isNaN(Date.parse(iso))) return iso
  }
  return new Date(statSync(file).mtimeMs).toISOString()
}

export function backupFileName(now: Date, label: string): string {
  return `publishing-${now.toISOString().replace(/[:.]/g, '-')}-${label}.db`
}

/** Keeps the newest 7 nightly/manual copies and the newest 3 made before a restore or import. */
export function pruneBackups(dir: string): void {
  const names = readdirSync(dir)
    .filter((f) => BACKUP_NAME.test(f))
    .sort()
  const safety = names.filter((f) => backupKind(f).startsWith('before-'))
  const regular = names.filter((f) => !backupKind(f).startsWith('before-'))
  for (const f of [
    ...regular.slice(0, Math.max(0, regular.length - KEEP_REGULAR)),
    ...safety.slice(0, Math.max(0, safety.length - KEEP_SAFETY)),
  ])
    rmSync(join(dir, f), { force: true })
}

const removeDb = (file: string) => {
  for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) rmSync(f, { force: true })
}

/** A plain single-file copy (no WAL), safe to read, check and change without touching the original. */
async function snapshot(source: string, dest: string): Promise<void> {
  removeDb(dest)
  try {
    const db = new Database(source, { readonly: true, fileMustExist: true })
    try {
      await db.backup(dest)
    } finally {
      db.close()
    }
  } catch (err) {
    if (!existsSync(source)) throw new UserError('That backup file is gone.')
    // A file that won't open read-only (e.g. no write access beside it): copy the bytes instead.
    try {
      copyFileSync(source, dest)
    } catch {
      throw new UserError(`That file can't be read: ${(err as Error).message}`)
    }
  }
  try {
    const db = new Database(dest)
    try {
      db.pragma('journal_mode = DELETE')
    } finally {
      db.close()
    }
  } catch {
    removeDb(dest)
    throw new UserError('That file isn’t a database (or it is damaged).')
  }
}

const hasTable = (db: Database.Database, table: string, schema = 'main') =>
  Boolean(db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type = 'table' AND name = ?`).get(table))

const columns = (db: Database.Database, table: string, schema = 'main') =>
  (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)

const count = (db: Database.Database, sql: string) => (db.prepare(sql).get() as { n: number }).n

/** Checks a database is a readable Reel Studio publishing database this app can use. */
function check(db: Database.Database): void {
  let ok: string
  try {
    ok = db.pragma('quick_check', { simple: true }) as string
  } catch {
    throw new UserError('That file isn’t a database (or it is damaged).')
  }
  if (ok !== 'ok') throw new UserError('That backup is damaged, so it can’t be restored.')
  if (!hasTable(db, 'videos') || !hasTable(db, '__drizzle_migrations'))
    throw new UserError('That file isn’t a Reel Studio publishing backup.')
  const last = db.prepare('SELECT max(created_at) AS w FROM "__drizzle_migrations"').get() as {
    w: number | null
  }
  if (Number(last.w ?? 0) > MIGRATIONS[MIGRATIONS.length - 1]!.when)
    throw new UserError('That backup was made by a newer Reel Studio. Update this app first.')
}

const SUBMITTED_SQL = SUBMITTED_STATES.map((s) => `'${s}'`).join(',')
const POST_SUBMITTED_SQL = POST_SUBMITTED_STATES.map((s) => `'${s}'`).join(',')

interface Facts {
  videos: number
  planned: number
  posted: number
  templates: number
  hashtagSets: number
}

function facts(db: Database.Database): Facts {
  const posts = hasTable(db, 'platform_posts')
  return {
    videos: count(db, 'SELECT count(*) AS n FROM videos'),
    // Videos with a plan on any platform that hasn't gone out yet.
    planned: count(
      db,
      `SELECT count(*) AS n FROM videos v WHERE (v.action IN ('SCHEDULE','POST_NOW') AND v.state NOT IN (${SUBMITTED_SQL}))` +
        (posts
          ? ` OR EXISTS (SELECT 1 FROM platform_posts p WHERE p.video_id = v.id AND p.action IN ('SCHEDULE','POST_NOW') AND p.state NOT IN (${POST_SUBMITTED_SQL}) AND p.state NOT IN ('FAILED','SKIPPED'))`
          : ''),
    ),
    posted:
      count(db, "SELECT count(*) AS n FROM videos WHERE state = 'PUBLISHED'") +
      (posts ? count(db, "SELECT count(*) AS n FROM platform_posts WHERE state = 'PUBLISHED'") : 0),
    templates: hasTable(db, 'caption_templates')
      ? count(db, 'SELECT count(*) AS n FROM caption_templates')
      : 0,
    hashtagSets: hasTable(db, 'hashtag_sets') ? count(db, 'SELECT count(*) AS n FROM hashtag_sets') : 0,
  }
}

/** Sent to Meta, per file hash: Facebook, and the platforms of posts sent. */
function sentFacts(db: Database.Database, schema = 'main'): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (hash: string, what: string) => out.set(hash, (out.get(hash) ?? new Set()).add(what))
  for (const r of db
    .prepare(
      `SELECT file_hash FROM ${schema}.videos WHERE state IN (${SUBMITTED_SQL}) OR fb_video_id IS NOT NULL OR finish_sent_at IS NOT NULL`,
    )
    .all() as Array<{ file_hash: string }>)
    add(r.file_hash, 'facebook')
  if (hasTable(db, 'platform_posts', schema))
    for (const r of db
      .prepare(
        `SELECT v.file_hash, p.platform FROM ${schema}.platform_posts p JOIN ${schema}.videos v ON v.id = p.video_id
         WHERE p.state IN (${POST_SUBMITTED_SQL}) OR p.container_id IS NOT NULL OR p.media_id IS NOT NULL OR p.publish_sent_at IS NOT NULL`,
      )
      .all() as Array<{ file_hash: string; platform: string }>)
      add(r.file_hash, r.platform)
  return out
}

/** The backups, newest first, with what each holds. */
export function listBackups(dir: string, scratch: string): BackupView[] {
  if (!existsSync(dir)) return []
  const out: BackupView[] = []
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .sort()
    .reverse()) {
    const file = join(dir, name)
    const view: BackupView = {
      name,
      at: backupAt(name, file),
      kind: backupKind(name),
      size: statSync(file).size,
      videos: null,
      planned: null,
      posted: null,
      error: null,
    }
    // Read from a scratch copy: opening a backup in place could leave WAL files beside it.
    const peek = join(scratch, 'backup-peek.db')
    try {
      removeDb(peek)
      copyFileSync(file, peek)
      const db = new Database(peek)
      try {
        check(db)
        Object.assign(view, facts(db))
      } finally {
        db.close()
      }
    } catch (err) {
      view.error = err instanceof UserError ? err.message : 'It can’t be read.'
    } finally {
      removeDb(peek)
    }
    out.push(view)
  }
  return out
}

/** Copies a candidate into the workspace, checks it and brings it up to this app's schema. */
async function prepareSource(file: string, dest: string): Promise<void> {
  await snapshot(file, dest)
  const db = new Database(dest)
  try {
    check(db)
    migrate(db)
  } catch (err) {
    db.close()
    removeDb(dest)
    throw err
  }
  db.close()
}

/** What restoring `file` would do, compared with the open database `current`. */
export async function restorePreview(
  current: Database.Database,
  paths: PublishingPaths,
  file: string,
): Promise<RestoreView> {
  const src = join(paths.root, 'restore-check.db')
  await prepareSource(file, src)
  const db = new Database(src, { readonly: true })
  try {
    const name = basename(file)
    const backupHashes = new Set(
      (db.prepare('SELECT file_hash FROM videos').all() as Array<{ file_hash: string }>).map(
        (r) => r.file_hash,
      ),
    )
    const sentThere = sentFacts(db)
    const sentHere = sentFacts(current)
    let sentSince = 0
    for (const [hash, platforms] of sentHere)
      for (const p of platforms) if (!sentThere.get(hash)?.has(p)) sentSince += 1
    const currentRows = current.prepare('SELECT file_hash FROM videos').all() as Array<{ file_hash: string }>
    const leaving = currentRows.filter(
      (r) => !backupHashes.has(r.file_hash) && !sentHere.has(r.file_hash),
    ).length
    return {
      source: name,
      at: BACKUP_NAME.test(name) ? backupAt(name, file) : new Date(statSync(file).mtimeMs).toISOString(),
      kind: backupKind(name),
      ...facts(db),
      currentVideos: currentRows.length,
      sentSince,
      leaving,
      applied: false,
    }
  } finally {
    db.close()
    removeDb(src)
  }
}

/** Settings a restore takes from the backup; the connection (app, port, API version) stays as it is. */
const RESTORED_SETTINGS = PUBLISHING_SETTING_KEYS.filter(
  (k) => k !== 'FACEBOOK_APP_ID' && k !== 'FACEBOOK_OAUTH_PORT' && k !== 'GRAPH_API_VERSION',
)
/** Facebook state of a video sent to Facebook, and what was posted with it. */
const FB_COLUMNS = [
  'action',
  'scheduled_at',
  'state',
  'publish_target',
  'fb_video_id',
  'fb_post_id',
  'fb_permalink',
  'bytes_uploaded',
  'finish_sent_at',
  'submitted_as',
  'missing_since',
  'published_at',
  'retry_count',
  'next_attempt_at',
  'last_error_code',
  'last_error',
]
const CONTENT_COLUMNS = ['caption', 'hashtags', 'title', 'caption_source']
const POST_COLUMNS = [
  'kind',
  'action',
  'scheduled_at',
  'state',
  'upload_path',
  'container_id',
  'container_created_at',
  'media_id',
  'permalink',
  'publish_sent_at',
  'missing_since',
  'published_at',
  'retry_count',
  'next_attempt_at',
  'last_error_code',
  'last_error',
]

type Row = Record<string, unknown>

function insertRow(db: Database.Database, table: string, row: Row, omit: string[] = []): number {
  const cols = columns(db, table).filter((c) => c in row && !omit.includes(c))
  const r = db
    .prepare(
      `INSERT INTO main.${table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    )
    .run(...cols.map((c) => row[c]))
  return Number(r.lastInsertRowid)
}

function updateRow(db: Database.Database, table: string, id: unknown, row: Row, cols: string[]): void {
  const present = columns(db, table).filter((c) => cols.includes(c))
  db.prepare(
    `UPDATE main.${table} SET ${present.map((c) => `"${c}" = ?`).join(', ')}, version = version + 1 WHERE id = ?`,
  ).run(...present.map((c) => row[c]), id)
}

const differs = (a: Row, b: Row, cols: string[]) => cols.some((c) => (a[c] ?? null) !== (b[c] ?? null))

/** Replaces a table's rows with the backup's, copying the columns both have. */
function replaceTable(db: Database.Database, table: string, where = ''): void {
  if (!hasTable(db, table, 'b')) return
  const both = columns(db, table).filter((c) => columns(db, table, 'b').includes(c))
  const list = both.map((c) => `"${c}"`).join(',')
  db.exec(`DELETE FROM main.${table} ${where}`)
  db.exec(`INSERT INTO main.${table} (${list}) SELECT ${list} FROM b.${table} ${where}`)
}

/**
 * Restores `file` over the closed publishing database at `paths.db`. Returns how many posts sent since
 * the backup were kept, and the name of the "before restore" copy.
 */
export async function performRestore(
  paths: PublishingPaths,
  file: string,
  now: Date,
): Promise<{ kept: number; safety: string; at: string | null }> {
  const src = join(paths.root, 'restore-source.db')
  const work = join(paths.root, 'restore-work.db')
  const at = BACKUP_NAME.test(basename(file)) ? backupAt(basename(file), file) : null
  // First the source (a "before restore" copy made now must never prune the backup being restored).
  await prepareSource(file, src)
  const safety = backupFileName(now, 'before-restore')
  await snapshot(paths.db, join(paths.backups, safety))
  // A restore cut short before (the app killed mid-way) may have left the copy and its journal:
  // SQLite would roll that old journal into the new copy.
  removeDb(work)
  copyFileSync(join(paths.backups, safety), work)

  let kept = 0
  const db = new Database(work)
  try {
    db.pragma('foreign_keys = OFF')
    db.prepare('ATTACH DATABASE ? AS b').run(src)
    db.transaction(() => {
      db.exec('CREATE TEMP TABLE cur_v AS SELECT * FROM main.videos')
      db.exec('CREATE TEMP TABLE cur_p AS SELECT * FROM main.platform_posts')
      // The library, templates, hashtag sets and series settings come from the backup.
      db.exec('DELETE FROM main.platform_posts')
      replaceTable(db, 'videos')
      replaceTable(db, 'platform_posts')
      replaceTable(db, 'caption_templates')
      replaceTable(db, 'hashtag_sets')
      replaceTable(db, 'app_state', "WHERE key LIKE 'series:%'")
      const keys = RESTORED_SETTINGS.map((k) => `'${k}'`).join(',')
      replaceTable(db, 'settings', `WHERE key IN (${keys})`)

      // Everything sent to Meta since stays as it is now.
      const curVideos = db.prepare('SELECT * FROM temp.cur_v').all() as Row[]
      const curPosts = db.prepare('SELECT * FROM temp.cur_p').all() as Row[]
      const byHash = db.prepare('SELECT * FROM main.videos WHERE file_hash = ?')
      const postOf = db.prepare('SELECT * FROM main.platform_posts WHERE video_id = ? AND platform = ?')
      const idTaken = db.prepare('SELECT 1 FROM main.videos WHERE id = ?')
      for (const c of curVideos) {
        const fbSent =
          SUBMITTED_STATES.includes(c['state'] as never) ||
          c['fb_video_id'] != null ||
          c['finish_sent_at'] != null
        const posts = curPosts.filter((p) => p['video_id'] === c['id'])
        const igSent = posts.filter(
          (p) =>
            POST_SUBMITTED_STATES.includes(p['state'] as never) ||
            p['container_id'] != null ||
            p['media_id'] != null ||
            p['publish_sent_at'] != null,
        )
        if (!fbSent && !igSent.length) continue
        const r = byHash.get(c['file_hash']) as Row | undefined
        if (!r) {
          // Sent, but added after the backup: it comes back whole.
          const newId = insertRow(db, 'videos', c, idTaken.get(c['id']) ? ['id'] : [])
          for (const p of posts) insertRow(db, 'platform_posts', { ...p, video_id: newId }, ['id'])
          kept += (fbSent ? 1 : 0) + igSent.length
          continue
        }
        if (fbSent && differs(r, c, FB_COLUMNS)) kept += 1
        if (differs(r, c, [...(fbSent ? FB_COLUMNS : []), ...CONTENT_COLUMNS]))
          updateRow(db, 'videos', r['id'], c, [...(fbSent ? FB_COLUMNS : []), ...CONTENT_COLUMNS])
        for (const p of igSent) {
          const rp = postOf.get(r['id'], p['platform']) as Row | undefined
          if (!rp) {
            insertRow(db, 'platform_posts', { ...p, video_id: r['id'] }, ['id'])
            kept += 1
          } else if (differs(rp, p, POST_COLUMNS)) {
            updateRow(db, 'platform_posts', rp['id'], p, POST_COLUMNS)
            kept += 1
          }
        }
      }

      // History stays, pointed at the restored videos by file hash (rows of videos gone are dropped).
      db.exec('CREATE TEMP TABLE idmap (old INTEGER PRIMARY KEY, new INTEGER)')
      db.exec(
        'INSERT INTO temp.idmap (old, new) SELECT c.id, v.id FROM temp.cur_v c LEFT JOIN main.videos v ON v.file_hash = c.file_hash',
      )
      for (const t of ['publish_attempts', 'post_metrics']) {
        db.exec(
          `DELETE FROM main.${t} WHERE video_id NOT IN (SELECT old FROM temp.idmap WHERE new IS NOT NULL)`,
        )
        db.exec(`UPDATE main.${t} SET video_id = (SELECT new FROM temp.idmap WHERE old = video_id)`)
      }
      for (const t of ['audit_events', 'job_events'])
        db.exec(
          `UPDATE main.${t} SET video_id = (SELECT new FROM temp.idmap WHERE old = video_id) WHERE video_id IS NOT NULL`,
        )

      // No leases carried over; in-flight posts are checked with Meta before anything new is sent.
      db.exec('UPDATE main.videos SET locked_by = NULL, lock_expires_at = NULL')
      db.exec('UPDATE main.platform_posts SET locked_by = NULL, lock_expires_at = NULL')
      db.exec("DELETE FROM main.settings WHERE key = 'app.lastReconcileAt'")
      db.prepare('INSERT INTO main.audit_events (at, actor, action, message) VALUES (?, ?, ?, ?)').run(
        now.toISOString(),
        'you',
        'restore',
        `Restored the backup ${at ? `from ${at.slice(0, 16).replace('T', ' ')} UTC ` : ''}(${basename(file)})` +
          (kept ? `; kept ${kept} post(s) sent since then` : ''),
      )
      const broken = db.prepare('PRAGMA foreign_key_check').all()
      if (broken.length) throw new UserError('The restored data didn’t fit together, so nothing was changed.')
    })()
    db.exec('DETACH DATABASE b')
    db.pragma('journal_mode = DELETE')
    // Only a whole, sound database is swapped in.
    if (db.pragma('quick_check', { simple: true }) !== 'ok')
      throw new UserError('The restored data didn’t check out, so nothing was changed.')
  } catch (err) {
    db.close()
    removeDb(work)
    removeDb(src)
    throw err
  }
  db.close()

  // The swap: only now does the live data change. If it fails, the copy made first goes back.
  try {
    removeDb(paths.db)
    renameSync(work, paths.db)
  } catch (err) {
    copyFileSync(join(paths.backups, safety), paths.db)
    throw err
  } finally {
    removeDb(src)
  }
  pruneBackups(paths.backups)
  return { kept, safety, at }
}
