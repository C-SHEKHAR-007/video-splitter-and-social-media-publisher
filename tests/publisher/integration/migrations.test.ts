import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate as drizzleMigrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, describe, expect, it } from 'vitest'
import { migrate, MIGRATIONS } from '../../../electron/publisher/core/db/migrations.js'
import { makeTempDir } from '../helpers.js'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../electron/publisher/core/migrations/', import.meta.url))

describe('bundled migrations', () => {
  let cleanup = () => {}
  afterEach(() => cleanup())

  it('recognise a database migrated by reel-cli (drizzle) and apply only the app migrations', () => {
    const tmp = makeTempDir()
    cleanup = tmp.cleanup
    // reel-cli's migrations folder: the first four entries, applied by drizzle's own migrator.
    const legacy = join(tmp.dir, 'drizzle')
    mkdirSync(join(legacy, 'meta'), { recursive: true })
    for (const m of MIGRATIONS.slice(0, 4))
      cpSync(join(MIGRATIONS_DIR, `${m.tag}.sql`), join(legacy, `${m.tag}.sql`))
    const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8')) as {
      entries: unknown[]
    }
    writeFileSync(
      join(legacy, 'meta/_journal.json'),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, 4) }),
    )

    const sqlite = new Database(join(tmp.dir, 'reels.db'))
    drizzleMigrate(drizzle(sqlite), { migrationsFolder: legacy })
    sqlite
      .prepare(
        "INSERT INTO videos (file_hash, file_path, filename, file_size, file_mtime) VALUES ('h', '/v.mp4', 'v.mp4', 1, 1)",
      )
      .run()

    expect(migrate(sqlite)).toBe(MIGRATIONS.length - 4)
    expect(migrate(sqlite)).toBe(0)
    const video = sqlite.prepare('SELECT filename, instagram_ready, source_run FROM videos').get()
    expect(video).toEqual({ filename: 'v.mp4', instagram_ready: 0, source_run: null })
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'jobs'").get()).toEqual({
      name: 'jobs',
    })
    sqlite.close()
  })

  it('apply everything to a new database once', () => {
    const sqlite = new Database(':memory:')
    expect(migrate(sqlite)).toBe(MIGRATIONS.length)
    expect(migrate(sqlite)).toBe(0)
    sqlite.close()
  })
})
