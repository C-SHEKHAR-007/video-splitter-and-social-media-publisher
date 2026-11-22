import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import { afterEach, describe, expect, it } from 'vitest'
import type { PublishingEvent } from '@shared/publishing'
import { checkNotifications, LiveAnnouncer } from '../../../electron/publisher/app/notifications.js'
import { setAppState } from '../../../electron/publisher/core/db/app-state.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Notifications that help (PLAN rev 20): grouped "it's live", a daily summary, missed posts and an
// expiring login told once (also after a restart), each with where a click goes.
describe('notifications', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })
  const TZ = 'Asia/Kolkata'
  const notes = () =>
    ctx.events.filter((e): e is Extract<PublishingEvent, { type: 'notify' }> => e.type === 'notify')
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)

  async function library(n: number) {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }) })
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
    return (await ctx.call('listVideos', {})).items.sort((a, b) => a.filename.localeCompare(b.filename))
  }

  it('preferences: problems only by default, validated', async () => {
    ctx = makeService()
    expect(await ctx.call('notifications', {})).toEqual({ posts: 'problems', digestAt: '21:00' })
    expect(await ctx.call('setNotifications', { posts: 'digest', digestAt: '20:30' })).toEqual({
      posts: 'digest',
      digestAt: '20:30',
    })
    await expect(ctx.call('setNotifications', { posts: 'digest', digestAt: '25:00' })).rejects.toThrow()
  })

  it('"it\'s live": only when asked for, grouped, the same episode on both platforms as one line', async () => {
    const vs = await library(3)
    const live = new LiveAnnouncer(ctx.pub, 60_000)
    live.add(vs[0]!.id, 'facebook')
    live.flush()
    expect(notes()).toHaveLength(0) // problems only

    await ctx.call('setNotifications', { posts: 'each', digestAt: '21:00' })
    live.add(vs[0]!.id, 'instagram')
    live.flush()
    expect(notes().at(-1)).toMatchObject({ title: 'Kismat · Ep 1 is live', target: { videoId: vs[0]!.id } })

    live.add(vs[1]!.id, 'facebook')
    live.add(vs[1]!.id, 'instagram')
    live.add(vs[2]!.id, 'instagram')
    live.flush()
    expect(notes().at(-1)).toMatchObject({
      title: '3 posts are live',
      body: 'Kismat · Ep 2 (Facebook + Instagram), Kismat · Ep 3 (Instagram)',
      target: { screen: 'calendar' },
    })
  })

  it('missed posts notify once, also after a restart; new ones notify again', async () => {
    const vs = await library(2)
    const past = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    sql(
      "UPDATE videos SET action = 'SCHEDULE', state = 'READY', caption = 'x', scheduled_at = ? WHERE id = ?",
      past(5),
      vs[0]!.id,
    )
    checkNotifications(ctx.pub)
    expect(notes().map((n) => [n.title, n.target])).toEqual([
      ['1 post(s) missed their time', { screen: 'home' }],
    ])
    checkNotifications(ctx.pub)
    await ctx.restart()
    checkNotifications(ctx.pub)
    expect(notes()).toHaveLength(1)
    sql(
      "UPDATE videos SET action = 'SCHEDULE', state = 'READY', caption = 'x', scheduled_at = ? WHERE id = ?",
      past(3),
      vs[1]!.id,
    )
    checkNotifications(ctx.pub)
    expect(notes()).toHaveLength(2)
  })

  it('the daily summary: once, at its time, not when the app was off for hours after it', async () => {
    const vs = await library(2)
    const now = DateTime.now().setZone(TZ)
    sql(
      "UPDATE videos SET state = 'PUBLISHED', published_at = ? WHERE id = ?",
      new Date().toISOString(),
      vs[0]!.id,
    )
    // Long past its time today: skipped.
    const old = now.minus({ hours: 4 })
    if (old.day === now.day) {
      await ctx.call('setNotifications', { posts: 'digest', digestAt: old.toFormat('HH:mm') })
      checkNotifications(ctx.pub)
      expect(notes()).toHaveLength(0)
    }
    const recent = now.minus({ minutes: 1 })
    if (recent.day === now.day) {
      await ctx.call('setNotifications', { posts: 'digest', digestAt: recent.toFormat('HH:mm') })
      checkNotifications(ctx.pub)
      checkNotifications(ctx.pub)
      const digests = notes().filter((n) => n.title === 'Today on Reel Studio')
      expect(digests).toHaveLength(1)
      expect(digests[0]!.body).toMatch(/^1 posted \(Facebook 1, Instagram 0\)\. Tomorrow: nothing planned\.$/)
    }
  })

  it('an Instagram login that could not be renewed: 7 days and 1 day before', async () => {
    ctx = makeService()
    setAppState(ctx.pub.db, 'instagram_login', 'direct')
    setAppState(ctx.pub.db, 'instagram_user_id', '1784')
    setAppState(ctx.pub.db, 'instagram_token_expires', new Date(Date.now() + 5 * 86_400_000).toISOString())
    checkNotifications(ctx.pub)
    checkNotifications(ctx.pub)
    expect(notes().map((n) => [n.title, n.target])).toEqual([
      ['Instagram login ends soon', { screen: 'instagram' }],
    ])
    setAppState(ctx.pub.db, 'instagram_token_expires', new Date(Date.now() + 12 * 3_600_000).toISOString())
    checkNotifications(ctx.pub)
    expect(notes()).toHaveLength(2)
  })
})
