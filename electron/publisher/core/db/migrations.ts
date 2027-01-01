import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import journal from '../migrations/meta/_journal.json'
import m0000 from '../migrations/0000_init.sql?raw'
import m0001 from '../migrations/0001_media_info.sql?raw'
import m0002 from '../migrations/0002_publish_target.sql?raw'
import m0003 from '../migrations/0003_platform_posts.sql?raw'
import m0004 from '../migrations/0004_app.sql?raw'
import m0005 from '../migrations/0005_cover.sql?raw'
import m0006 from '../migrations/0006_submitted_as.sql?raw'

/**
 * The migrations, bundled into the app (there is no migrations folder on disk once packaged).
 * Applied exactly like drizzle's own migrator: same `__drizzle_migrations` table, same hash (sha256 of
 * the file) and order (the journal's `when`), so a database brought over from reel-cli is recognised
 * and only the app's new migrations run on it.
 */
const SQL: Record<string, string> = {
  '0000_init': m0000,
  '0001_media_info': m0001,
  '0002_publish_target': m0002,
  '0003_platform_posts': m0003,
  '0004_app': m0004,
  '0005_cover': m0005,
  '0006_submitted_as': m0006,
}

export interface Migration {
  tag: string
  when: number
  sql: string
}

export const MIGRATIONS: Migration[] = journal.entries.map((e) => {
  const sql = SQL[e.tag]
  if (sql === undefined) throw new Error(`migration ${e.tag} is missing from the bundle`)
  return { tag: e.tag, when: e.when, sql }
})

export function migrate(sqlite: Database.Database, migrations: Migration[] = MIGRATIONS): number {
  sqlite.exec(
    'CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)',
  )
  const last = sqlite
    .prepare('SELECT created_at FROM "__drizzle_migrations" ORDER BY created_at DESC LIMIT 1')
    .get() as { created_at: number } | undefined
  let applied = 0
  const run = sqlite.transaction(() => {
    for (const m of migrations) {
      if (last && Number(last.created_at) >= m.when) continue
      for (const statement of m.sql.split('--> statement-breakpoint')) {
        if (statement.trim()) sqlite.exec(statement)
      }
      sqlite
        .prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)')
        .run(createHash('sha256').update(m.sql).digest('hex'), m.when)
      applied += 1
    }
  })
  run()
  return applied
}
