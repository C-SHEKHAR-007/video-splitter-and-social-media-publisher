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
      return ctx.pub.jobs.get(id)!.result as { posts: number; failed: number; noAccess: string[] }
    }
    for (let i = 0; i < 3; i++) expect((await run('scheduler')).failed).toBe(1)
    expect(await run('scheduler')).toMatchObject({ posts: 1, failed: 0 })
    expect((await run('you')).failed).toBe(1)
  })
  // What Meta really answers (2026-11-23): a token without read_insights gets #100 for a batch and #200
  // for one metric; Instagram says #10 "does not have permission".
  const metaError = (message: string, code: number) =>
    new Response(JSON.stringify({ error: { message, code, type: 'OAuthException' } }), {
      status: code === 200 ? 403 : 400,
      headers: { 'content-type': 'application/json' },
    })
  /** Mock Meta with `answer` in front of the insights calls; counts those calls. */
  async function withInsights(answer: (path: string, metric: string) => Response | undefined) {
    const meta = createMockMeta({ latencyMs: 0 })
    const calls: string[] = []
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      if (/\/(video_insights|insights)$/.test(url.pathname) && !url.pathname.includes('/me/')) {
        const metric = url.searchParams.get('metric') ?? ''
        calls.push(`${url.pathname.split('/').slice(-2).join('/')}?${metric}`)
        const r = answer(url.pathname, metric)
        if (r) return r
      }
      return meta.fetch(input, init)
    }
    const vs = await library(['a.mp4', 'b.mp4', 'c.mp4'], { fetch, openUrl: meta.openUrl })
    await ctx.connect()
    ctx.pub.settings.set('app.analyticsGranted', 'true')
    vs.forEach((v, i) => publish(v.id, 1, 9 + i))
    return { vs, calls }
  }
  const sync = async (by: 'scheduler' | 'you' = 'scheduler') => {
    const { startInsights } = await import('../../../electron/publisher/app/tasks.js')
    const id = startInsights(ctx.pub, by)
    await ctx.pub.jobs.wait(id)
    return ctx.pub.jobs.get(id)!.result as { posts: number; failed: number; noAccess: string[] }
  }

  it('Facebook access gone: asks once, stops the sync, and Analytics offers to grant it again', async () => {
    let refused = true
    const { calls } = await withInsights((_path, metric) =>
      !refused
        ? undefined
        : metric.includes(',')
          ? metaError('(#100) The value must be a valid insights metric', 100)
          : metaError('(#200) read_insights permission missing', 200),
    )
    expect(await sync()).toMatchObject({ failed: 0, noAccess: ['facebook'] })
    // One post: the batch, then single metrics until the first says "permission" — not every post.
    expect(new Set(calls.map((c) => c.split('/')[0])).size).toBe(1)
    expect(ctx.pub.settings.get('app.analyticsGranted')).toBeUndefined()
    const view = await ctx.call('analytics', { days: 30 })
    expect(view).toMatchObject({ insights: 'not-granted', accessMissing: ['facebook'] })
    expect(ctx.pub.settings.get('app.insightsFailures')).toBeUndefined() // not blamed on the posts

    // Granted again outside the app (the token it has gains the permission): Sync now reads the numbers,
    // and the app counts access as granted again, so the background sync resumes.
    refused = false
    expect(await sync('you')).toMatchObject({ posts: 3, failed: 0, noAccess: [] })
    expect(ctx.pub.settings.get('app.analyticsGranted')).toBe('true')
    expect(await ctx.call('analytics', { days: 30 })).toMatchObject({ insights: 'ok', accessMissing: [] })
  })

  it('no numbers is a failure (left alone after three), and a metric Meta dropped is asked once a run', async () => {
    const { calls } = await withInsights((path, metric) => {
      if (path.includes('fb-1/')) return new Response(JSON.stringify({ data: [] }), { status: 200 })
      if (metric.includes('blue_reels_play_count') && metric.includes(','))
        return metaError('(#100) The value must be a valid insights metric', 100)
      if (metric === 'post_video_social_actions')
        return metaError('(#100) The value must be a valid insights metric', 100)
      return undefined
    })
    const first = await sync()
    expect(first).toMatchObject({ posts: 3, failed: 1, noAccess: [] })
    expect(calls.filter((c) => c.endsWith('?post_video_social_actions'))).toHaveLength(1)
    const saved = ctx.pub.handle.sqlite.prepare('SELECT DISTINCT video_id FROM post_metrics').all()
    expect(saved).toHaveLength(2)
    for (let i = 0; i < 2; i++) {
      sql('DELETE FROM post_metrics')
      expect((await sync()).failed).toBe(1)
    }
    sql('DELETE FROM post_metrics')
    expect(await sync()).toMatchObject({ posts: 2, failed: 0 })
  })
  it('Instagram alone refused: Facebook keeps syncing, Instagram waits for a new grant', async () => {
    const { vs, calls } = await withInsights((path) =>
      path.endsWith('/insights') && !path.endsWith('video_insights')
        ? metaError('(#10) Application does not have permission for this action', 10)
        : undefined,
    )
    for (const v of vs)
      sql(
        "INSERT INTO platform_posts (video_id, platform, state, media_id, published_at) VALUES (?, 'instagram', 'PUBLISHED', ?, ?)",
        v.id,
        `ig-${v.id}`,
        new Date().toISOString(),
      )
    expect(await sync()).toMatchObject({ posts: 3, failed: 0, noAccess: ['instagram'] }) // one Instagram try, not counted
    expect(ctx.pub.settings.get('app.analyticsGranted')).toBe('true')
    expect((await ctx.call('analytics', { days: 30 })).accessMissing).toEqual(['instagram'])
    sql('DELETE FROM post_metrics')
    const before = calls.filter((c) => c.includes('ig-')).length
    expect(await sync()).toMatchObject({ posts: 3, noAccess: ['instagram'] })
    expect(calls.filter((c) => c.includes('ig-')).length).toBe(before)
  })
  it('a Page video Facebook turned into a Reel is read with the Reel metrics', async () => {
    const { vs } = await withInsights((_path, metric) =>
      metric.startsWith('total_video')
        ? new Response(JSON.stringify({ data: [] }), { status: 200 })
        : undefined,
    )
    sql("UPDATE videos SET publish_target = 'VIDEO' WHERE id = ?", vs[0]!.id)
    expect(await sync()).toMatchObject({ posts: 3, failed: 0 })
    const row = ctx.pub.handle.sqlite
      .prepare("SELECT metrics FROM post_metrics WHERE video_id = ? AND platform = 'facebook'")
      .get(vs[0]!.id) as { metrics: string }
    expect(JSON.parse(row.metrics)).toHaveProperty('blue_reels_play_count')
  })
})
