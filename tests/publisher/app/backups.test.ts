import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { findPost } from '../../../electron/publisher/core/db/platform-post-repository.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Backups and moving (PLAN rev 19): restore brings back the library, templates and settings, keeps
// the connection, the history and every post sent since; a settings file moves settings to a new PC.
describe('backups and restore', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })

  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)
  const byName = async () =>
    Object.fromEntries(
      (await ctx.call('listVideos', {})).items.map((v) => [v.filename.replace('.mp4', ''), v]),
    )

  async function add(names: string[]) {
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = names.map((n) => {
      const p = join(dir, `${n}.mp4`)
      writeFileSync(p, `video ${n}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
  }
  async function backup() {
    const { jobId } = await ctx.call('backupNow', {})
    await ctx.pub.jobs.wait(jobId)
    return (await ctx.call('listBackups', {}))[0]!
  }

  async function start() {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }) })
    await ctx.connect()
    await ctx.call('updateSettings', { values: { TIMEZONE: 'Asia/Kolkata' } })
    await add(['ep1', 'ep2', 'ep3'])
    const v = await byName()
    await ctx.call('bulkUpdate', { ids: Object.values(v).map((x) => x.id), patch: { caption: 'A' } })
    await ctx.call('bulkUpdate', {
      ids: [v['ep3']!.id],
      patch: {
        instagram: { action: 'SCHEDULE', scheduledAt: new Date(Date.now() + 86_400_000).toISOString() },
      },
    })
    await ctx.call('saveCaptionTemplate', { name: 'T1', caption: 'Ep {n}', hashtags: [] })
  }

  it('a backup from before 1.0.1 still restores, and a post settled as deleted stays settled', async () => {
    await start()
    const ids = await byName()
    const sent = new Date(Date.now() - 86_400_000).toISOString()
    sql(
      "UPDATE videos SET state = 'SCHEDULED', action = 'SCHEDULE', scheduled_at = ?, fb_video_id = 'fb-1' WHERE id = ?",
      sent,
      ids['ep1']!.id,
    )
    const b = await backup()
    const old = new Database(join(ctx.pub.paths.backups, b.name))
    for (const [table, column] of [
      ['videos', 'submitted_as'],
      ['videos', 'missing_since'],
      ['platform_posts', 'missing_since'],
    ])
      old.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`)
    old.exec(
      'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)',
    )
    old.close()
    sql(
      "UPDATE videos SET state = 'SKIPPED', action = 'SKIP', last_error_code = 'GONE', submitted_as = 'schedule' WHERE id = ?",
      ids['ep1']!.id,
    )

    await ctx.call('restoreBackup', { name: b.name, apply: true })
    expect(
      ctx.pub.handle.sqlite
        .prepare("SELECT state, last_error_code, submitted_as FROM videos WHERE fb_video_id = 'fb-1'")
        .get(),
    ).toEqual({ state: 'SKIPPED', last_error_code: 'GONE', submitted_as: 'schedule' })
  })

  it('lists backups with what they hold', async () => {
    await start()
    const b = await backup()
    expect(b).toMatchObject({ kind: 'manual', videos: 3, planned: 1, posted: 0, error: null })
    writeFileSync(join(ctx.pub.paths.backups, 'notes.db'), 'not a database')
    const list = await ctx.call('listBackups', {})
    expect(list.find((x) => x.name === 'notes.db')?.error).toBeTruthy()
  })

  it('restores the library, keeps posts sent since, the connection and the history', async () => {
    await start()
    const b = await backup()
    const before = await byName()
    // After the backup: a caption edit, a new unsent video, Facebook and Instagram posts sent, a video
    // added and posted, a template, a setting.
    await ctx.call('bulkUpdate', { ids: [before['ep1']!.id], patch: { caption: 'B' } })
    await add(['ep4', 'ep5'])
    const now = await byName()
    const sent = new Date().toISOString()
    sql(
      "UPDATE videos SET state = 'PUBLISHED', fb_video_id = 'fb-2', published_at = ?, caption = 'A posted' WHERE id = ?",
      sent,
      now['ep2']!.id,
    )
    sql(
      "UPDATE platform_posts SET state = 'PUBLISHED', media_id = 'm-3', published_at = ? WHERE video_id = ?",
      sent,
      now['ep3']!.id,
    )
    sql(
      "UPDATE videos SET state = 'PUBLISHED', fb_video_id = 'fb-5', published_at = ? WHERE id = ?",
      sent,
      now['ep5']!.id,
    )
    sql(
      "INSERT INTO publish_attempts (video_id, platform, step, outcome) VALUES (?, 'facebook', 'FINISH', 'ok')",
      now['ep2']!.id,
    )
    await ctx.call('saveCaptionTemplate', { name: 'T2', caption: 'new', hashtags: [] })
    await ctx.call('updateSettings', { values: { TIMEZONE: 'Europe/London' } })

    const preview = await ctx.call('restoreBackup', { name: b.name, apply: false })
    expect(preview).toMatchObject({ videos: 3, currentVideos: 5, sentSince: 3, leaving: 1, applied: false })
    expect((await byName())['ep4']).toBeDefined() // a preview changes nothing

    const r = await ctx.call('restoreBackup', { name: b.name, apply: true })
    expect(r.applied).toBe(true)
    expect(r.safety).toMatch(/before-restore\.db$/)

    const after = await byName()
    expect(Object.keys(after).sort()).toEqual(['ep1', 'ep2', 'ep3', 'ep5'])
    expect(after['ep1']!.caption).toBe('A')
    expect(after['ep2']).toMatchObject({ state: 'PUBLISHED', caption: 'A posted' })
    expect(findPost(ctx.pub.db, after['ep3']!.id, 'instagram')).toMatchObject({
      state: 'PUBLISHED',
      mediaId: 'm-3',
    })
    expect(after['ep5']!.state).toBe('PUBLISHED')
    expect((await ctx.call('captionTemplates', {})).map((t) => t.name)).toEqual(['T1'])
    const settings = await ctx.call('settings', {})
    expect(settings.values.TIMEZONE).toBe('Asia/Kolkata')
    expect(settings.values.FACEBOOK_APP_ID).toBe('1111')
    expect((await ctx.call('accounts', {})).facebook.connected).toBe(true)
    // History follows its video; nothing is posted again.
    const attempts = ctx.pub.handle.sqlite.prepare('SELECT video_id FROM publish_attempts').all() as Array<{
      video_id: number
    }>
    expect(attempts.map((a) => a.video_id)).toContain(after['ep2']!.id)
    const plan = await ctx.call('publishPreview', {})
    expect(plan.items.filter((i) => i.decision.kind === 'now' || i.decision.kind === 'schedule')).toEqual([])
    expect((await ctx.call('activity', {})).some((a) => a.action === 'restore')).toBe(true)

    // Undo: the copy made before the restore puts everything back.
    await ctx.call('restoreBackup', { name: r.safety!, apply: true })
    const undone = await byName()
    expect(Object.keys(undone).sort()).toEqual(['ep1', 'ep2', 'ep3', 'ep4', 'ep5'])
    expect(undone['ep1']!.caption).toBe('B')
    expect((await ctx.call('settings', {})).values.TIMEZONE).toBe('Europe/London')
  })

  it('refuses a damaged or foreign file, a newer app’s backup, and a restore while sending', async () => {
    await start()
    const b = await backup()
    const bad = join(ctx.dir, 'bad.db')
    writeFileSync(bad, 'nonsense')
    await expect(ctx.call('restoreBackup', { path: bad, apply: false })).rejects.toThrow(
      /isn’t a database|damaged/,
    )
    const foreign = join(ctx.dir, 'foreign.db')
    new Database(foreign).exec('CREATE TABLE t (x)')
    await expect(ctx.call('restoreBackup', { path: foreign, apply: false })).rejects.toThrow(
      /isn’t a Reel Studio/,
    )
    const newer = join(ctx.dir, 'newer.db')
    const n = new Database(join(ctx.pub.paths.backups, b.name), { readonly: true })
    await n.backup(newer)
    n.close()
    const w = new Database(newer)
    w.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run(
      'x',
      9_999_999_999_999,
    )
    w.close()
    await expect(ctx.call('restoreBackup', { path: newer, apply: false })).rejects.toThrow(
      /newer Reel Studio/,
    )

    let release = () => {}
    ctx.pub.jobs.start({ kind: 'reconcile', title: 'Check with Meta', startedBy: 'you' }, () => {
      return new Promise<void>((r) => (release = r))
    })
    await expect(ctx.call('restoreBackup', { name: b.name, apply: true })).rejects.toThrow(
      /Wait until “Check with Meta”/,
    )
    release()
    await ctx.pub.jobs.idle()
    // Nothing changed by the refusals.
    expect(Object.keys(await byName())).toHaveLength(3)
  })
})

describe('settings file', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })

  it('exports without secrets and imports on another computer, showing changes first', async () => {
    ctx = makeService()
    await ctx.call('updateSettings', {
      values: { FACEBOOK_APP_ID: '1111', TIMEZONE: 'America/New_York', REEL_SLOTS: '09:00,20:00' },
      appSecret: 'very-secret',
    })
    await ctx.call('saveCaptionTemplate', { name: 'Episode', caption: 'Ep {n}', hashtags: ['story'] })
    await ctx.call('saveHashtagSet', { name: 'Hindi', hashtags: ['hindi', 'kahani'] })
    const { json, settings, templates } = await ctx.call('exportSettings', {})
    expect(json).not.toContain('very-secret')
    expect([settings, templates]).toEqual([3, 1])
    await ctx.cleanup()

    // The new computer: some settings of its own, a template with the same name.
    ctx = makeService()
    await ctx.call('updateSettings', { values: { QUOTA_PER_24H: '20' } })
    await ctx.call('saveCaptionTemplate', { name: 'episode', caption: 'old', hashtags: [] })
    const preview = await ctx.call('importSettings', { content: json, apply: false })
    expect(preview.settings.map((s) => s.key).sort()).toEqual([
      'FACEBOOK_APP_ID',
      'QUOTA_PER_24H',
      'REEL_SLOTS',
      'TIMEZONE',
    ])
    expect(preview.templates).toEqual({ added: [], replaced: ['Episode'], same: 0 })
    expect(preview.hashtagSets.added).toEqual(['Hindi'])
    expect((await ctx.call('settings', {})).values.TIMEZONE).not.toBe('America/New_York')

    const r = await ctx.call('importSettings', { content: json, apply: true })
    expect(r.backup).toMatch(/before-import\.db$/)
    const values = (await ctx.call('settings', {})).values
    expect(values).toMatchObject({
      TIMEZONE: 'America/New_York',
      REEL_SLOTS: '09:00,20:00',
      FACEBOOK_APP_ID: '1111',
    })
    expect(values.QUOTA_PER_24H).toBe((await ctx.call('settings', {})).defaults.QUOTA_PER_24H)
    expect((await ctx.call('captionTemplates', {}))[0]).toMatchObject({
      caption: 'Ep {n}',
      hashtags: ['story'],
    })
    // Importing again changes nothing.
    const again = await ctx.call('importSettings', { content: json, apply: false })
    expect([again.settings.length, again.templates.same, again.hashtagSets.same]).toEqual([0, 1, 1])
  })

  it('skips values that don’t validate and refuses files that aren’t ours', async () => {
    ctx = makeService()
    const file = (more: object) =>
      JSON.stringify({ app: 'reel-studio', kind: 'publishing-settings', format: 1, ...more })
    const r = await ctx.call('importSettings', {
      content: file({ settings: { REEL_SLOTS: 'tea time', TIMEZONE: 'America/New_York', MAGIC: '1' } }),
      apply: true,
    })
    expect(r.problems.join(' ')).toMatch(/REEL_SLOTS/)
    expect(r.problems.join(' ')).toMatch(/MAGIC/)
    expect((await ctx.call('settings', {})).values.TIMEZONE).toBe('America/New_York')
    await expect(ctx.call('importSettings', { content: 'hello', apply: false })).rejects.toThrow(/isn’t JSON/)
    await expect(ctx.call('importSettings', { content: '{"app":"x"}', apply: false })).rejects.toThrow(
      /isn’t a Reel Studio settings file/,
    )
    await expect(ctx.call('importSettings', { content: file({ format: 9 }), apply: false })).rejects.toThrow(
      /newer Reel Studio/,
    )
  })
})
