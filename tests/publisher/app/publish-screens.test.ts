import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { setAppState } from '../../../electron/publisher/core/db/app-state.js'
import { platformPosts, videos } from '../../../electron/publisher/core/db/schema.js'
import { LOST_POST_CODE } from '../../../electron/publisher/core/domain/states.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// What the Publish screens are told: late posts are marked everywhere, lists page past 500, "Post now"
// changes nothing until it is confirmed, and posts that may be live already are never retried in bulk.
describe('what the Publish screens show', () => {
  let ctx: ReturnType<typeof makeService>
  let clock: number
  const H = 3_600_000
  const at = (hours: number) => new Date(clock + hours * H).toISOString()

  afterEach(async () => {
    await ctx.cleanup()
  })

  /** n captioned parts of one series; their ids in episode order. */
  async function start(n: number, connect = true): Promise<number[]> {
    clock = Date.now()
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }), now: () => new Date(clock) })
    if (connect) await ctx.connect()
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = Array.from({ length: n }, (_, i) => {
      const p = join(dir, `Kismat_part_${i + 1}.mp4`)
      writeFileSync(p, `video ${i}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    const ids = (await ctx.call('listVideos', { sort: 'newest', limit: 500 })).items
      .map((v) => v.id)
      .reverse()
    for (const id of ids) await ctx.call('bulkUpdate', { ids: [id], patch: { caption: `Part ${id}` } })
    return ids
  }
  const setVideo = (id: number, v: Partial<typeof videos.$inferInsert>) =>
    ctx.pub.db.update(videos).set(v).where(eq(videos.id, id)).run()
  const setPost = (id: number, v: Partial<typeof platformPosts.$inferInsert>) =>
    ctx.pub.db.update(platformPosts).set(v).where(eq(platformPosts.videoId, id)).run()
  const one = async (id: number) => (await ctx.call('getVideo', { id }))!
  const schedule = (id: number, hours: number) =>
    ctx.call('bulkUpdate', { ids: [id], patch: { action: 'SCHEDULE', scheduledAt: at(hours) } })
  const planInstagram = (id: number, hours: number) =>
    ctx.call('bulkUpdate', {
      ids: [id],
      patch: { instagram: { action: 'SCHEDULE', scheduledAt: at(hours) } },
    })

  it('marks posts whose time passed, in lists, Series and the calendar', async () => {
    const [a, b, c] = (await start(3)) as [number, number, number]
    await schedule(a, 2)
    await planInstagram(a, 2)
    await schedule(b, 48)
    setVideo(c, { state: 'SCHEDULED', action: 'SCHEDULE', scheduledAt: at(2), fbVideoId: '99' })
    expect((await one(a)).overdue).toBe(false)
    expect((await one(c)).overdue).toBe(false)

    clock += 6 * H
    expect(await one(a)).toMatchObject({ overdue: true, instagram: { overdue: true } })
    expect((await one(b)).overdue).toBe(false)
    // Sent to Facebook, hours past its time and still not confirmed live.
    expect((await one(c)).overdue).toBe(true)

    const [s] = await ctx.call('listSeries', {})
    expect(s!.facebook).toMatchObject({ missed: 2, scheduled: 1 })
    expect(s!.instagram).toMatchObject({ missed: 1, scheduled: 0 })
    expect(s!.issues[0]).toMatchObject({ kind: 'missed', videoIds: [a, c] })

    const entries = await ctx.call('calendar', { from: at(-24), to: at(72) })
    expect(entries.map((e) => [e.videoId, e.platform, e.overdue])).toEqual(
      expect.arrayContaining([
        [a, 'facebook', true],
        [a, 'instagram', true],
        [b, 'facebook', false],
        [c, 'facebook', true],
      ]),
    )
  })

  it('pages past 500 videos, and lists due posts first', async () => {
    const [a, b, c] = (await start(3)) as [number, number, number]
    const template = ctx.pub.db.select().from(videos).where(eq(videos.id, a)).get()!
    for (let i = 0; i < 520; i++)
      ctx.pub.db
        .insert(videos)
        .values({ ...template, id: undefined, filePath: `/gone/${i}.mp4`, fileHash: `hash-${i}` } as never)
        .run()
    const first = await ctx.call('listVideos', { limit: 500 })
    expect([first.items.length, first.total, first.nextCursor]).toEqual([500, 523, 500])
    const rest = await ctx.call('listVideos', { limit: 500, cursor: first.nextCursor! })
    expect([rest.items.length, rest.nextCursor]).toEqual([23, null])
    expect(new Set([...first.items, ...rest.items].map((v) => v.id)).size).toBe(523)

    await schedule(a, 30)
    await schedule(b, 20)
    await ctx.call('bulkUpdate', { ids: [c], patch: { action: 'POST_NOW' } })
    const due = await ctx.call('listVideos', { filter: { states: ['READY', 'HELD'] }, sort: 'time' })
    expect(due.items.map((v) => v.id)).toEqual([c, b, a])
  })

  it('Facebook "Post now" is only planned until it is confirmed, autopilot or not', async () => {
    const [a] = (await start(1)) as [number]
    await schedule(a, 60 * 24)
    await ctx.call('setScheduler', { autopilot: true })
    const before = await one(a)

    const plan = await ctx.call('publishPreview', { ids: [a], postNow: true })
    expect(plan.items).toMatchObject([{ videoId: a, decision: { kind: 'now' } }])
    expect(plan.submits).toBe(1)
    // The question is open (or was cancelled) while the background loop runs: nothing moves.
    await ctx.service.scheduler.tick()
    await ctx.pub.jobs.idle()
    expect(await one(a)).toMatchObject({
      state: before.state,
      action: 'SCHEDULE',
      scheduledAt: before.scheduledAt,
      version: before.version,
    })

    // Confirmed (twice, a double click): one run, and it goes live.
    const params = { ids: [a], postNow: true, idempotencyKey: 'post-now-test' }
    const first = await ctx.call('publish', params)
    await ctx.pub.jobs.wait(first.jobId)
    expect((await ctx.call('publish', params)).jobId).toBe(first.jobId)
    expect(await one(a)).toMatchObject({ state: 'PUBLISHED', action: 'POST_NOW' })
  })

  it('a "Post now" that can’t go out says why, and stays as it was', async () => {
    const [a] = (await start(1)) as [number]
    await schedule(a, 48)
    await ctx.call('bulkUpdate', { ids: [a], patch: { caption: null } })
    const plan = await ctx.call('publishPreview', { ids: [a], postNow: true })
    expect(plan.submits).toBe(0)
    expect(plan.items[0]!.decision.kind).toBe('invalid')
    expect((await one(a)).action).toBe('SCHEDULE')
  })

  it('the Instagram queue holds what is still to post; live and skipped ones are apart', async () => {
    const ids = (await start(5)) as [number, number, number, number, number]
    for (const [i, id] of ids.entries()) await planInstagram(id, 24 * (i + 1))
    setPost(ids[0], { state: 'PUBLISHED', publishedAt: at(-48) })
    setPost(ids[1], { state: 'PUBLISHED', publishedAt: at(-24) })
    await ctx.call('bulkUpdate', { ids: [ids[2]], patch: { instagram: { action: 'SKIP' } } })
    const s = await ctx.call('instagramStatus', {})
    expect(s.queue.map((q) => q.videoId)).toEqual([ids[3], ids[4]])
    expect(s.recent.map((q) => q.videoId)).toEqual([ids[2], ids[1], ids[0]])
  })

  it('"Don’t post on Instagram" leaves no trace on the calendar or among the planned', async () => {
    const [a, b] = (await start(2)) as [number, number]
    await planInstagram(a, 48)
    await planInstagram(b, 48)
    await ctx.call('bulkUpdate', { ids: [a], patch: { instagram: { action: 'SKIP' } } })
    // Older data: no action any more, its time left behind.
    setPost(b, { state: 'NEW', action: null, scheduledAt: at(48) })
    const ids = async (instagram: 'planned' | 'none') =>
      (await ctx.call('listVideos', { filter: { instagram }, sort: 'time' })).items.map((v) => v.id)
    expect(await ids('planned')).toEqual([])
    expect(await ids('none')).toEqual([a, b])
    expect(await ctx.call('calendar', { from: at(0), to: at(96) })).toEqual([])
  })

  it('resuming and disconnecting reach the open screens', async () => {
    await start(1)
    const settingsAfter = async (fn: () => Promise<unknown>) => {
      ctx.events.length = 0
      await fn()
      return ctx.events.some((e) => e.type === 'settings')
    }
    setAppState(ctx.pub.db, 'instagram_paused', 'true')
    setAppState(ctx.pub.db, 'publishing_paused', 'true')
    expect(await settingsAfter(() => ctx.call('instagramResume', {}))).toBe(true)
    expect(await settingsAfter(() => ctx.call('resumePublishing', {}))).toBe(true)
    expect(await settingsAfter(() => ctx.call('disconnectFacebook', {}))).toBe(true)
  })

  it('a series planned on one platform isn’t held back by the other', async () => {
    const ids = await start(3)
    for (const [i, id] of ids.entries()) await planInstagram(id, 24 * (60 + i))
    const key = (await ctx.call('listSeries', {}))[0]!.key
    const plan = (facebook: boolean) =>
      ctx.call('seriesSchedule', {
        key,
        startDate: at(24).slice(0, 10),
        times: ['20:00'],
        everyDays: 1,
        mode: 'replan',
        fromEpisode: facebook ? undefined : 3,
        facebook,
        instagram: !facebook,
        instagramOffsetMinutes: 0,
        apply: false,
      })
    expect(Date.parse((await plan(true)).rows[0]!.facebookAt!)).toBeLessThan(clock + 72 * H)
    // On the same platform, the episodes that keep their times still come first.
    expect(Date.parse((await plan(false)).rows[0]!.instagramAt!)).toBeGreaterThan(clock + 24 * 61 * H)
  })

  it('never retries a post that may be live along with others; only when asked for', async () => {
    const [a, b] = (await start(2)) as [number, number]
    for (const id of [a, b]) {
      await schedule(id, 48)
      await planInstagram(id, 48)
      const lastErrorCode = id === a ? LOST_POST_CODE : 'OTHER'
      setVideo(id, { state: 'FAILED', lastErrorCode })
      setPost(id, { state: 'FAILED', lastErrorCode })
    }
    expect(await one(a)).toMatchObject({ lost: true, instagram: { lost: true } })
    expect(await one(b)).toMatchObject({ lost: false, instagram: { lost: false } })
    expect(await ctx.call('retry', {})).toEqual({ reset: 1, lost: 1 })
    expect(await ctx.call('instagramRetry', {})).toEqual({ reset: 1, lost: 1 })
    expect(await one(a)).toMatchObject({ state: 'FAILED', instagram: { state: 'FAILED' } })
    expect((await one(b)).state).toBe('READY')
    // Dragging it on the calendar isn't a retry either.
    const entries = await ctx.call('calendar', { from: at(0), to: at(96) })
    expect(entries.filter((e) => e.videoId === a).map((e) => e.movable)).toEqual([false, false])
    // Nor does Instagram's Auto-schedule take it.
    const auto = await ctx.call('instagramSchedule', { ids: [a], reset: true, apply: false })
    expect(auto.rows).toEqual([])

    expect(await ctx.call('retry', { ids: [a], confirmLost: true })).toEqual({ reset: 1, lost: 0 })
    expect(await ctx.call('instagramRetry', { ids: [a], confirmLost: true })).toEqual({ reset: 1, lost: 0 })
    expect(await one(a)).toMatchObject({ state: 'READY', lost: false, instagram: { state: 'READY' } })
  })

  it('a lost post said to be deleted is settled for good', async () => {
    const [a] = (await start(1)) as [number]
    await schedule(a, 48)
    await planInstagram(a, 48)
    setVideo(a, { state: 'FAILED', lastErrorCode: LOST_POST_CODE })
    setPost(a, { state: 'FAILED', lastErrorCode: LOST_POST_CODE })
    await ctx.call('bulkUpdate', { ids: [a], patch: { action: 'SKIP' } })
    await ctx.call('bulkUpdate', { ids: [a], patch: { instagram: { action: 'SKIP' } } })
    expect(await one(a)).toMatchObject({
      state: 'SKIPPED',
      lost: false,
      instagram: { state: 'SKIPPED', lost: false },
    })
    expect(await ctx.call('retry', { ids: [a] })).toEqual({ reset: 0, lost: 0 })
    expect(await ctx.call('instagramRetry', { ids: [a] })).toEqual({ reset: 0, lost: 0 })
  })

  it('catch-up "spaced" leaves Facebook half an hour for the first upload', async () => {
    const [a] = (await start(1)) as [number]
    await schedule(a, 1)
    clock += 3 * H
    const r = await ctx.call('catchUp', {
      action: 'post-spaced',
      ids: [a],
      apply: false,
      platform: 'facebook',
    })
    expect(Date.parse(r.changes[0]!.at!) - clock).toBe(30 * 60_000)
  })

  it('the analytics file has links that open', async () => {
    const [a] = (await start(1)) as [number]
    setVideo(a, { state: 'PUBLISHED', publishedAt: at(-1), fbPermalink: '/reel/123/' })
    expect((await ctx.call('analyticsCsv', { days: 7 })).csv).toContain('https://www.facebook.com/reel/123/')
  })
})
