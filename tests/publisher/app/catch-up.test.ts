import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import { afterEach, describe, expect, it } from 'vitest'
import { daysToPushBack } from '../../../electron/publisher/app/catch-up.js'
import { findPost } from '../../../electron/publisher/core/db/platform-post-repository.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Catch-up "push the rest back": missed posts take their places again and everything after them moves
// by whole days, keeping episode order and spacing.
describe('catch-up: push the rest back', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })

  const TZ = 'Asia/Kolkata'
  // The daily posting time, a few hours from now: today's slot is always ahead, whatever the hour the
  // tests run (a fixed 20:00 failed in the evening).
  const base = DateTime.now().setZone(TZ).startOf('hour').plus({ hours: 3 })
  const slot = (dayOffset: number) => base.plus({ days: dayOffset })
  /** Days needed for the post two days ago to be at least 10 minutes ahead. */
  const expectedDays = () => (slot(0).toMillis() > Date.now() + 10 * 60_000 ? 2 : 3)

  async function library(n: number) {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }) })
    await ctx.connect()
    await ctx.call('updateSettings', { values: { TIMEZONE: TZ } })
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = Array.from({ length: n }, (_, i) => {
      const p = join(dir, `Kismat_part_${i + 1}.mp4`)
      writeFileSync(p, `video ${i + 1}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    const items = (await ctx.call('listVideos', {})).items.sort((a, b) =>
      a.filename.localeCompare(b.filename),
    )
    await ctx.call('bulkUpdate', { ids: items.map((v) => v.id), patch: { caption: 'Kismat' } })
    return items.map((v) => v.id)
  }
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)

  it('counts whole days in the publishing timezone', () => {
    const now = new Date('2026-11-22T04:00:00Z') // 09:30 in India
    expect(daysToPushBack('2026-11-20T14:30:00Z', now, TZ, 600_000)).toBe(2) // 20:00 two days ago → today 20:00
    expect(daysToPushBack('2026-11-21T03:55:00Z', now, TZ, 600_000)).toBe(2) // 09:25 yesterday: +1 is past +10 min
    expect(daysToPushBack('2026-11-21T04:30:00Z', now, TZ, 600_000)).toBe(1)
  })

  it('Instagram: keeps order and spacing; failed and skipped posts stay', async () => {
    const ids = await library(5)
    // One a day: episodes 1 and 2 missed, 3 and 4 still ahead, 5 skipped.
    for (const [i, id] of ids.entries())
      await ctx.call('bulkUpdate', {
        ids: [id],
        patch: {
          instagram: {
            action: 'SCHEDULE',
            scheduledAt: slot(i + 1)
              .toUTC()
              .toISO()!,
          },
        },
      })
    for (const [i, id] of ids.entries())
      sql(
        'UPDATE platform_posts SET scheduled_at = ? WHERE video_id = ?',
        slot(i - 2)
          .toUTC()
          .toISO(),
        id,
      )
    sql("UPDATE platform_posts SET action = 'SKIP', state = 'SKIPPED' WHERE video_id = ?", ids[4])

    const status = await ctx.call('instagramStatus', {})
    expect(status.overdue.map((o) => o.videoId).sort()).toEqual([ids[0], ids[1]].sort())
    const preview = await ctx.call('catchUp', { action: 'push-back', ids: [ids[0]!, ids[1]!], apply: false })
    const days = expectedDays()
    expect(preview.pushBack).toEqual({ days, later: 2, kept: 0 })
    expect(preview.changes.map((c) => c.label)).toEqual([
      'Kismat · Ep 1',
      'Kismat · Ep 2',
      'Kismat · Ep 3',
      'Kismat · Ep 4',
    ])
    // Nothing saved by a preview.
    expect(findPost(ctx.pub.db, ids[0]!, 'instagram')?.scheduledAt).toBe(slot(-2).toUTC().toISO())

    await ctx.call('catchUp', { action: 'push-back', ids: [ids[0]!, ids[1]!], apply: true })
    for (let i = 0; i < 4; i++)
      expect(findPost(ctx.pub.db, ids[i]!, 'instagram')?.scheduledAt).toBe(
        slot(i - 2 + days)
          .toUTC()
          .toISO(),
      )
    expect(findPost(ctx.pub.db, ids[4]!, 'instagram')?.state).toBe('SKIPPED')
    expect((await ctx.call('instagramStatus', {})).overdue).toHaveLength(0)
  })

  it('Facebook: posts already handed to Facebook keep their times', async () => {
    const ids = await library(3)
    for (const [i, id] of ids.entries())
      sql(
        "UPDATE videos SET action = 'SCHEDULE', state = 'READY', scheduled_at = ? WHERE id = ?",
        slot(i - 1)
          .toUTC()
          .toISO(),
        id,
      )
    // Episode 3 is already at Facebook, scheduled there.
    sql("UPDATE videos SET state = 'SCHEDULED', fb_video_id = 'fb-3' WHERE id = ?", ids[2])
    const preview = await ctx.call('catchUp', {
      action: 'push-back',
      ids: [ids[0]!],
      apply: false,
      platform: 'facebook',
    })
    expect(preview.pushBack?.kept).toBe(1)
    expect(preview.changes.map((c) => c.videoId)).toEqual([ids[0], ids[1]])

    const r = await ctx.call('catchUp', {
      action: 'push-back',
      ids: [ids[0]!],
      apply: true,
      platform: 'facebook',
    })
    expect(r.applied).toBe(true)
    const rows = (await ctx.call('listVideos', {})).items.sort((a, b) => a.filename.localeCompare(b.filename))
    expect(rows[2]!.scheduledAt).toBe(slot(1).toUTC().toISO())
    expect(Date.parse(rows[0]!.scheduledAt!)).toBeGreaterThan(Date.now())
    expect(Date.parse(rows[1]!.scheduledAt!) - Date.parse(rows[0]!.scheduledAt!)).toBe(86_400_000)
  })

  it('a Facebook upload a rate limit stopped (half done) is caught up and resumed, not restarted', async () => {
    const ids = await library(2)
    const past = DateTime.now().minus({ hours: 3 }).toUTC().toISO()
    sql(
      "UPDATE videos SET action = 'SCHEDULE', state = 'UPLOADING', fb_video_id = 'fb-x', scheduled_at = ?, next_attempt_at = ? WHERE id = ?",
      past,
      past,
      ids[0],
    )
    const overview = await ctx.call('overview', {})
    expect(overview.attention.find((a) => a.kind === 'facebook-overdue')?.videoIds).toContain(ids[0])
    await ctx.call('catchUp', { action: 'reschedule', ids: [ids[0]!], apply: true, platform: 'facebook' })
    const row = ctx.pub.handle.sqlite
      .prepare('SELECT state, fb_video_id, scheduled_at FROM videos WHERE id = ?')
      .get(ids[0]) as {
      state: string
      fb_video_id: string
      scheduled_at: string
    }
    expect(row).toMatchObject({ state: 'UPLOADING', fb_video_id: 'fb-x' })
    expect(Date.parse(row.scheduled_at)).toBeGreaterThan(Date.now())
  })
})
