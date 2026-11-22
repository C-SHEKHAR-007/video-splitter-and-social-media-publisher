import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockMeta } from '../../../electron/publisher/app/mock-meta.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// Analytics (PLAN rev 20): the range applies to every card, each post counts with its latest numbers,
// best hours average views, honest access states, CSV export, insights that keep failing are left alone.
describe('analytics', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })
  const TZ = 'Asia/Kolkata'
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)

  async function library(names: string[], over: Parameters<typeof makeService>[0] = {}) {
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }), ...over })
    await ctx.call('updateSettings', { values: { TIMEZONE: TZ } })
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = names.map((n) => {
      const p = join(dir, n)
      writeFileSync(p, `video ${n}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    return (await ctx.call('listVideos', {})).items.sort((a, b) => a.filename.localeCompare(b.filename))
  }
  /** Published on Facebook `daysAgo` days ago at `hour`:00 (publishing timezone). */
  const publish = (id: number, daysAgo: number, hour: number) => {
    const at = DateTime.now().setZone(TZ).minus({ days: daysAgo }).set({ hour, minute: 0, second: 0 })
    sql(
      "UPDATE videos SET state = 'PUBLISHED', fb_video_id = ?, published_at = ? WHERE id = ?",
      `fb-${id}`,
      at.toUTC().toISO(),
      id,
    )
  }
  const metrics = (id: number, platform: string, m: Record<string, number>, hoursAgo = 1) =>
    sql(
      'INSERT INTO post_metrics (video_id, platform, captured_at, metrics) VALUES (?, ?, ?, ?)',
      id,
      platform,
      new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
      JSON.stringify(m),
    )

  it('counts posts in the range with their latest numbers; top posts, series and formats', async () => {
    const all = await library(['Kismat_part_1.mp4', 'Kismat_part_2.mp4', 'Kismat_part_3.mp4', 'holiday.mp4'])
    const vs = [1, 2, 3].map((n) => all.find((v) => v.filename === `Kismat_part_${n}.mp4`)!)
    publish(vs[0]!.id, 2, 20)
    publish(vs[1]!.id, 3, 20)
    publish(vs[2]!.id, 40, 20) // outside 30 days
    // Snapshots are cumulative: the later one counts, never the sum.
    metrics(vs[0]!.id, 'facebook', { views: 100, reach: 80, total_interactions: 5 }, 10)
    metrics(vs[0]!.id, 'facebook', { views: 300, reach: 200, total_interactions: 12 }, 1)
    metrics(vs[1]!.id, 'facebook', {
      blue_reels_play_count: 50,
      post_impressions_unique: 40,
      post_video_social_actions: 3,
    })
    metrics(vs[2]!.id, 'facebook', { views: 9999 })

    const a = await ctx.call('analytics', { days: 30 })
    expect(a.posted).toEqual({ facebook: 2, instagram: 0 })
    expect(a.totals).toEqual({ views: 350, reach: 240, interactions: 15, withNumbers: 2 })
    expect(a.topPosts.map((p) => [p.label, p.views])).toEqual([
      ['Kismat · Ep 1', 300],
      ['Kismat · Ep 2', 50],
    ])
    expect(a.series).toEqual([
      expect.objectContaining({
        name: 'Kismat',
        episodes: 3,
        facebook: 2,
        instagram: 0,
        views: 350,
        avgViews: 175,
      }),
    ])
    expect(a.formats[0]).toMatchObject({ label: 'Facebook Reel · 31–60 s', posts: 2, avgViews: 175 })
    expect(a.heatmapKind).toBe('views')
    // 90 days takes the older one in too.
    expect((await ctx.call('analytics', { days: 90 })).totals.views).toBe(350 + 9999)
  })

  it('best hours: averages, and posting times suggested only with enough posts', async () => {
    const names = Array.from({ length: 7 }, (_, i) => `Show_part_${i + 1}.mp4`)
    const vs = await library(names)
    const plan: Array<[number, number]> = [
      [9, 100],
      [9, 140],
      [14, 900],
      [14, 1100],
      [20, 500],
      [20, 700],
    ]
    plan.forEach(([hour, views], i) => {
      publish(vs[i]!.id, i + 1, hour)
      metrics(vs[i]!.id, 'facebook', { views })
    })
    let a = await ctx.call('analytics', { days: 30 })
    expect(a.bestTimes.hours).toEqual([
      { hour: 9, posts: 2, avgViews: 120 },
      { hour: 14, posts: 2, avgViews: 1000 },
      { hour: 20, posts: 2, avgViews: 600 },
    ])
    expect(a.bestTimes.suggestion).toEqual(['09:00', '14:00', '20:00'])
    // One post fewer with views: no suggestion yet.
    sql('DELETE FROM post_metrics WHERE video_id = ?', vs[0]!.id)
    a = await ctx.call('analytics', { days: 30 })
    expect(a.bestTimes.suggestion).toBeNull()
  })

  it('says why numbers are missing', async () => {
    await library(['a.mp4'])
    expect((await ctx.call('analytics', { days: 30 })).insights).toBe('not-granted')
    ctx.pub.settings.set('app.analyticsGranted', 'true')
    expect((await ctx.call('analytics', { days: 30 })).insights).toBe('never-synced')
    ctx.pub.settings.set('app.lastInsightsSync', new Date().toISOString())
    expect((await ctx.call('analytics', { days: 30 })).insights).toBe('no-data')
  })

  it('CSV: one row per post, Excel-safe (UTF-8 mark, no formulas from file names)', async () => {
    const vs = await library(['=HYPERLINK.mp4', 'किस्मत_part_1.mp4'])
    publish(vs[0]!.id, 1, 9)
    publish(vs[1]!.id, 1, 10)
    metrics(vs[1]!.id, 'facebook', { views: 42, reach: 30 })
    const { csv, rows } = await ctx.call('analyticsCsv', { days: 7 })
    expect(rows).toBe(2)
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('﻿Published,Platform,Episode,File,Views,Reach,Interactions,Link')
    expect(lines[1]).toContain(",'=HYPERLINK.mp4,")
    expect(lines[2]).toMatch(/,Facebook,.*,किस्मत_part_1\.mp4,42,30,,$/)
  })

  it('insights that keep failing are left alone after three tries; Sync now tries again', async () => {
    const meta = createMockMeta({ latencyMs: 0 })
    let gone = ''
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (gone && url.includes(`/${gone}/video_insights`))
        return new Response(JSON.stringify({ error: { message: 'Unsupported get request', code: 10 } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      return meta.fetch(input, init)
    }
    const vs = await library(['a.mp4', 'b.mp4'], { fetch, openUrl: meta.openUrl })
    await ctx.connect()
    publish(vs[0]!.id, 1, 9)
    publish(vs[1]!.id, 1, 10)
    gone = `fb-${vs[0]!.id}`
    const run = async (by: 'scheduler' | 'you') => {
      const { startInsights } = await import('../../../electron/publisher/app/tasks.js')
      const id = startInsights(ctx.pub, by)
      await ctx.pub.jobs.wait(id)
      sql('DELETE FROM post_metrics') // make every post due again
      return ctx.pub.jobs.get(id)!.result as { posts: number; failed: number }
    }
    for (let i = 0; i < 3; i++) expect((await run('scheduler')).failed).toBe(1)
    expect(await run('scheduler')).toEqual({ posts: 1, failed: 0 })
    expect((await run('you')).failed).toBe(1)
  })
})
