import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import { afterEach, describe, expect, it } from 'vitest'
import type { SeriesSummary } from '@shared/publishing'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Series: parts of one story grouped from the library, scheduled and shifted in episode order.
describe('series', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx.cleanup()
  })

  const TZ = 'Asia/Kolkata'
  const tomorrow = () => DateTime.now().setZone(TZ).plus({ days: 1 }).toISODate()!
  const local = (iso: string | null) => DateTime.fromISO(iso!, { zone: TZ })

  /** Adds files named like the person's ("Kismat_ki_aankhe_part_7.mp4"), out of order. */
  async function add(names: string[]) {
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = names.map((n) => {
      const p = join(dir, n)
      writeFileSync(p, `video ${n}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
  }
  const kismat = (n: number) => `Kismat_ki_aankhe_part_${n}.mp4`
  const series = async (): Promise<SeriesSummary> => (await ctx.call('listSeries', {}))[0]!
  const detail = async () => ctx.call('seriesDetail', { key: (await series()).key })
  const byEpisode = async () => Object.fromEntries((await detail()).episodes.map((e) => [e.episode, e.video]))

  async function start() {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }) })
    await ctx.call('updateSettings', { values: { TIMEZONE: TZ } })
  }

  it('groups parts by name, in episode order, and says what needs doing', async () => {
    await start()
    await add([kismat(10), kismat(2), kismat(1), 'Chef_part_01.mp4', 'Chef_part_02.mp4', 'holiday.mp4'])
    const list = await ctx.call('listSeries', {})
    expect(list.map((s) => [s.name, s.episodes])).toEqual([
      ['Chef', 2],
      ['Kismat ki aankhe', 3],
    ])
    const k = list[1]!
    expect(k.facebook).toMatchObject({ unplanned: 3, scheduled: 0, published: 0 })
    expect(k.issues.map((i) => i.kind)).toContain('no-caption')
    const d = await ctx.call('seriesDetail', { key: k.key })
    expect(d.episodes.map((e) => e.episode)).toEqual([1, 2, 10])
  })

  it('schedules one a day at 20:00 (the configured timezone), in episode order', async () => {
    await start()
    await add([kismat(3), kismat(1), kismat(2)])
    const key = (await series()).key
    const opts = {
      key,
      startDate: tomorrow(),
      times: ['20:00'],
      everyDays: 1,
      mode: 'after-last' as const,
      facebook: true,
      instagram: false,
      instagramOffsetMinutes: 0,
    }
    const preview = await ctx.call('seriesSchedule', { ...opts, apply: false })
    expect(preview.rows.map((r) => r.episode)).toEqual([1, 2, 3])
    const times = preview.rows.map((r) => local(r.facebookAt))
    expect(times.map((t) => t.toFormat('HH:mm'))).toEqual(['20:00', '20:00', '20:00'])
    expect(times.map((t) => t.toISODate())).toEqual(
      [0, 1, 2].map((d) => local(`${tomorrow()}T12:00:00`).plus({ days: d }).toISODate()),
    )
    expect((await byEpisode())[1]!.action).toBeNull() // a preview changes nothing

    await ctx.call('seriesSchedule', { ...opts, apply: true })
    const eps = await byEpisode()
    expect([1, 2, 3].map((n) => eps[n]!.action)).toEqual(['SCHEDULE', 'SCHEDULE', 'SCHEDULE'])
    expect(eps[1]!.scheduledAt).toBe(preview.rows[0]!.facebookAt)
    expect((await series()).facebook).toMatchObject({ scheduled: 3, unplanned: 0 })
  })

  it('new episodes go after the last scheduled one, never into earlier gaps', async () => {
    await start()
    await add([kismat(1), kismat(2)])
    const key = (await series()).key
    const opts = {
      key,
      startDate: tomorrow(),
      times: ['09:00', '20:00'],
      everyDays: 2,
      mode: 'after-last' as const,
      facebook: true,
      instagram: false,
      instagramOffsetMinutes: 0,
      apply: true,
    }
    await ctx.call('seriesSchedule', opts)
    await add([kismat(4), kismat(3)])
    const more = await ctx.call('seriesSchedule', { ...opts, apply: false })
    expect(more.rows.map((r) => r.episode)).toEqual([3, 4])
    const eps = await byEpisode()
    // Two a day (09:00 and 20:00) every other day: 1 and 2 fill the first day, 3 and 4 the next one.
    expect(local(eps[2]!.scheduledAt).toFormat('HH:mm')).toBe('20:00')
    expect(more.rows.map((r) => local(r.facebookAt).toFormat('HH:mm'))).toEqual(['09:00', '20:00'])
    expect(local(more.rows[0]!.facebookAt).diff(local(eps[1]!.scheduledAt), 'days').days).toBe(2)
  })

  it('re-plan moves every episode not yet sent; Instagram follows with an offset', async () => {
    await start()
    await ctx.connect()
    await add([kismat(1), kismat(2)])
    const key = (await series()).key
    const plan = await ctx.call('seriesSchedule', {
      key,
      startDate: tomorrow(),
      times: ['18:30'],
      everyDays: 1,
      mode: 'replan',
      facebook: true,
      instagram: true,
      instagramOffsetMinutes: 30,
      apply: true,
    })
    expect(plan.skipped).toEqual([])
    const eps = await byEpisode()
    expect(local(eps[1]!.scheduledAt).toFormat('HH:mm')).toBe('18:30')
    expect(local(eps[1]!.instagram!.scheduledAt).toFormat('HH:mm')).toBe('19:00')
    expect((await series()).instagram).toMatchObject({ scheduled: 2 })
  })

  it('shifts times keeping the order, refuses the past, and flags gaps and order problems', async () => {
    await start()
    await add([kismat(1), kismat(2), kismat(3)])
    const key = (await series()).key
    await ctx.call('seriesSchedule', {
      key,
      startDate: tomorrow(),
      times: ['20:00'],
      everyDays: 1,
      mode: 'after-last',
      facebook: true,
      instagram: false,
      instagramOffsetMinutes: 0,
      apply: true,
    })
    const before = await byEpisode()
    const ids = [before[2]!.id, before[3]!.id]
    const shifted = await ctx.call('shiftTimes', {
      ids,
      minutes: 24 * 60,
      facebook: true,
      instagram: false,
      apply: true,
    })
    expect(shifted.rows).toHaveLength(2)
    const after = await byEpisode()
    expect(Date.parse(after[3]!.scheduledAt!) - Date.parse(before[3]!.scheduledAt!)).toBe(86_400_000)

    const back = await ctx.call('shiftTimes', {
      ids,
      minutes: -30 * 24 * 60,
      facebook: true,
      instagram: false,
      apply: false,
    })
    expect(back.rows).toEqual([])
    expect(back.skipped[0]!.reason).toMatch(/past/)

    // Episode 2 later than 3: out of order. Episode 1 without a time: a gap.
    await ctx.call('shiftTimes', {
      ids: [after[2]!.id],
      minutes: 3 * 24 * 60,
      facebook: true,
      instagram: false,
      apply: true,
    })
    await ctx.call('bulkUpdate', { ids: [after[1]!.id], patch: { action: null, scheduledAt: null } })
    const kinds = (await series()).issues.map((i) => i.kind)
    expect(kinds).toContain('order')
    expect(kinds).toContain('gap')
  })

  it('keeps a name and caption per series, and spots episodes sharing one caption', async () => {
    await start()
    await add([kismat(1), kismat(2), kismat(3)])
    const key = (await series()).key
    await ctx.call('bulkUpdate', {
      ids: (await detail()).episodes.map((e) => e.video.id),
      patch: { caption: 'किस्मत की आँख 👁️ | Part:' },
    })
    expect((await series()).issues.map((i) => i.kind)).toContain('same-caption')
    const saved = await ctx.call('saveSeries', {
      key,
      name: 'Kismat Ki Aankh',
      caption: 'किस्मत की आँख 👁️ | Part: {part}',
      hashtags: ['#KismatKiAankh', 'HindiStory'],
    })
    expect(saved).toMatchObject({
      name: 'Kismat Ki Aankh',
      caption: 'किस्मत की आँख 👁️ | Part: {part}',
      hashtags: ['KismatKiAankh', 'HindiStory'],
    })
    expect((await series()).name).toBe('Kismat Ki Aankh')
  })
})
