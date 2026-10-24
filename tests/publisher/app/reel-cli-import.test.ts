import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate as drizzleMigrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, describe, expect, it } from 'vitest'
import { parseDotenv } from '../../../electron/publisher/app/reel-cli-import.js'
import { MIGRATIONS } from '../../../electron/publisher/core/db/migrations.js'
import type { TokenKey } from '../../../electron/publisher/core/facebook/token-store.js'
import { makeTempDir } from '../helpers.js'
import { makeService } from './service-helpers.js'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../electron/publisher/core/migrations/', import.meta.url))

/** A reel-cli workspace as reel-cli leaves it: .env, data/reels.db (drizzle), config/page-profile.yaml. */
function makeReelCliWorkspace(root: string): { db: string } {
  const legacy = join(root, '..', 'drizzle')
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

  mkdirSync(join(root, 'data'), { recursive: true })
  mkdirSync(join(root, 'config'), { recursive: true })
  const file = join(root, 'data', 'reels.db')
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  drizzleMigrate(drizzle(sqlite), { migrationsFolder: legacy })
  const video = sqlite.prepare(
    'INSERT INTO videos (file_hash, file_path, filename, file_size, file_mtime, state, action, scheduled_at) VALUES (?, ?, ?, 1, 1, ?, ?, ?)',
  )
  video.run('h1', join(root, 'videos', 'a.mp4'), 'a.mp4', 'PUBLISHED', 'SCHEDULE', '2026-09-01T10:00:00.000Z')
  video.run('h2', join(root, 'videos', 'b.mp4'), 'b.mp4', 'READY', 'SCHEDULE', '2026-11-01T10:00:00.000Z')
  sqlite
    .prepare(
      "INSERT INTO platform_posts (video_id, platform, action, scheduled_at, state) VALUES (2, 'instagram', 'SCHEDULE', ?, 'READY')",
    )
    .run('2026-11-01T10:30:00.000Z')
  sqlite
    .prepare("INSERT INTO app_state (key, value) VALUES ('page_id', '101'), ('page_name', 'Drama Page')")
    .run()
  sqlite.close()
  writeFileSync(
    join(root, '.env'),
    [
      '# reel-cli settings',
      'FACEBOOK_APP_ID=1111',
      'FACEBOOK_APP_SECRET="cli-secret"',
      'REEL_SLOTS=10:00,18:00',
      'TIMEZONE=Asia/Kolkata',
      'QUOTA_PER_24H=99',
      'DATABASE_URL=./data/reels.db',
    ].join('\n'),
  )
  writeFileSync(join(root, 'config', 'page-profile.yaml'), 'tone: friendly\n')
  return { db: file }
}

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

describe('import from reel-cli', () => {
  let ctx: ReturnType<typeof makeService>
  let tmp: ReturnType<typeof makeTempDir>
  afterEach(async () => {
    await ctx.cleanup()
    tmp.cleanup()
  })

  const secrets: Partial<Record<TokenKey, string>> = { 'page:101': 'CLI-PAGE-TOKEN', user: 'CLI-USER' }
  const readSecret = (key: TokenKey) => secrets[key]

  it('previews, imports a copy, and never changes the reel-cli workspace', async () => {
    tmp = makeTempDir()
    const root = join(tmp.dir, 'reel-cli', 'workspace')
    const { db } = makeReelCliWorkspace(root)
    const before = sha(db)
    ctx = makeService({ readReelCliSecret: readSecret })

    const preview = await ctx.call('reelCliImportPreview', { path: join(tmp.dir, 'reel-cli') })
    expect(preview).toMatchObject({
      ok: true,
      path: root,
      videos: 2,
      published: 1,
      instagramPosts: 1,
      pageName: 'Drama Page',
      hasToken: true,
      workerRunning: false,
    })
    expect(preview.settings).toEqual(
      expect.arrayContaining(['FACEBOOK_APP_ID', 'REEL_SLOTS', 'FACEBOOK_APP_SECRET']),
    )

    const { jobId } = await ctx.call('importFromReelCli', { path: root, copyVideos: false })
    await ctx.pub.jobs.wait(jobId)
    const job = await ctx.call('getJob', { id: jobId })
    expect(job?.status).toBe('succeeded')
    expect(job?.result).toMatchObject({ videos: 2, instagramPosts: 1, token: true })
    expect(job?.events.some((e) => e.message.includes('QUOTA_PER_24H'))).toBe(true) // 99 is out of range

    const page = await ctx.call('listVideos', {})
    expect(page.total).toBe(2)
    expect(page.items.find((v) => v.filename === 'b.mp4')?.instagram?.state).toBe('READY')
    const settings = await ctx.call('settings', {})
    expect(settings.values.REEL_SLOTS).toBe('10:00,18:00')
    expect(settings.secrets.FACEBOOK_APP_SECRET).toBe(true)
    expect(ctx.store.get('page:101')).toBe('CLI-PAGE-TOKEN')
    expect((await ctx.call('accounts', {})).facebook).toMatchObject({
      connected: true,
      pageName: 'Drama Page',
    })
    // You confirm the switch: the scheduler waits.
    expect((await ctx.call('scheduler', {})).paused).toBe(true)
    expect(ctx.pub.settings.get('app.pageProfile')).toBe('tone: friendly\n')

    expect(sha(db)).toBe(before)
    // A second import is refused (the library isn't empty any more).
    expect((await ctx.call('reelCliImportPreview', { path: root })).ok).toBe(false)
  })

  it('refuses while reel-cli’s worker is running', async () => {
    tmp = makeTempDir()
    const root = join(tmp.dir, 'ws')
    makeReelCliWorkspace(root)
    writeFileSync(join(root, 'data', 'worker.lock'), String(process.pid))
    ctx = makeService({ readReelCliSecret: readSecret })
    const preview = await ctx.call('reelCliImportPreview', { path: root })
    expect(preview).toMatchObject({ ok: false, workerRunning: true })
    const { jobId } = await ctx.call('importFromReelCli', { path: root, copyVideos: false })
    await ctx.pub.jobs.wait(jobId)
    expect((await ctx.call('getJob', { id: jobId }))?.error).toMatch(/worker is running/)
  })

  it('reads .env files the way reel-cli wrote them', () => {
    tmp = makeTempDir()
    ctx = makeService()
    expect(parseDotenv('A=1\n# c\nexport B="two words"\nC=x # note\nD=\'q\'')).toEqual({
      A: '1',
      B: 'two words',
      C: 'x',
      D: 'q',
    })
  })

  it('connects just the Page reel-cli is connected to, after checking its token', async () => {
    ctx = makeService({
      readReelCliSecret: (k: TokenKey) => ({ 'page:101': 'MOCK-PAGE-TOKEN', user: 'CLI-USER' })[k as string],
    })
    tmp = makeTempDir()
    const root = join(tmp.dir, 'workspace')
    const { db } = makeReelCliWorkspace(root)
    const before = sha(db)
    const accounts = await ctx.call('useReelCliPage', { path: root })
    expect(accounts.facebook).toMatchObject({ connected: true, pageId: '101', pageName: 'Drama Page' })
    expect((await ctx.call('settings', {})).values.FACEBOOK_APP_ID).toBe('1111') // taken from reel-cli
    expect(ctx.store.get('page:101')).toBe('MOCK-PAGE-TOKEN')
    expect((await ctx.call('listVideos', {})).total).toBe(0) // nothing else imported
    expect(sha(db)).toBe(before)
  })

  it('refuses reel-cli’s Page when its token no longer works', async () => {
    ctx = makeService({ readReelCliSecret: () => undefined })
    tmp = makeTempDir()
    const root = join(tmp.dir, 'workspace')
    makeReelCliWorkspace(root)
    await expect(ctx.call('useReelCliPage', { path: root })).rejects.toThrow(/token was not found/)
  })
})
