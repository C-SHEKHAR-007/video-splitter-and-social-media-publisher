import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockMeta } from '../../../electron/publisher/app/mock-meta.js'
import { startInsights } from '../../../electron/publisher/app/tasks.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

// The insights sync never blames a post for what isn't its fault (audit 1.0.1): no connection, a rate
// limit, a dead login, or another post's odd answer.
describe('insights sync', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => {
    await ctx?.cleanup()
  })
  type Answer = (path: string, metric: string) => Response | null
  let answer: Answer | null = null
  let calls: string[] = []
  const sql = (q: string, ...args: unknown[]) => ctx.pub.handle.sqlite.prepare(q).run(...args)
  const metaError = (code: number, message: string, subcode?: number) =>
    new Response(
      JSON.stringify({ error: { message, code, error_subcode: subcode, type: 'OAuthException' } }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' },
      },
    )
  const badMetric = () => metaError(100, '(#100) The value must be a valid insights metric')

  async function posted(n: number) {
    answer = null
    calls = []
    const meta = createMockMeta({ latencyMs: 0 })
    const fetch = (async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('insights')) {
        const metric = url.searchParams.get('metric') ?? ''
        calls.push(`${url.pathname.split('/').at(-2)}?${metric}`)
        const r = answer?.(url.pathname, metric)
        if (r) return r
      }
      return meta.fetch(input, init)
    }) as typeof globalThis.fetch
    ctx = makeService({ probe: async () => mediaInfo({ durationS: 40 }), fetch, openUrl: meta.openUrl })
    await ctx.connect()
    const dir = join(ctx.dir, 'downloads')
    mkdirSync(dir, { recursive: true })
    const paths = Array.from({ length: n }, (_, i) => {
      const p = join(dir, `part-${i + 1}.mp4`)
      writeFileSync(p, `video ${i}`)
      return p
    })
    const { jobId } = await ctx.call('addVideos', { paths, copy: false })
    await ctx.pub.jobs.wait(jobId)
    sql(
      "UPDATE videos SET state = 'PUBLISHED', fb_video_id = 'fb-' || id, published_at = ?",
      new Date(Date.now() - 86_400_000).toISOString(),
    )
    ctx.pub.settings.set('app.analyticsGranted', 'true')
  }
  const sync = async () => {
    const id = startInsights(ctx.pub, 'scheduler')
    await ctx.pub.jobs.wait(id)
    return ctx.pub.jobs.get(id)!.result as { posts: number; failed: number; stopped: string | null }
  }

  it.each([
    [
      'offline',
      () => {
        throw new TypeError('fetch failed')
      },
    ],
    ['a rate limit', () => metaError(4, 'Application request limit reached')],
    ['a dead login', () => metaError(190, 'Error validating access token', 463)],
  ] as Array<[string, Answer]>)('%s stops the run and counts against no post', async (_name, a) => {
    await posted(3)
    answer = a
    for (let i = 0; i < 4; i++) {
      calls = []
      const r = await sync()
      expect(r).toMatchObject({ failed: 0 })
      expect(r.stopped).toBeTruthy()
      expect(new Set(calls.map((c) => c.split('?')[0])).size).toBe(1) // the others aren't asked
    }
    expect(ctx.pub.settings.get('app.lastInsightsSync')).toBeUndefined() // it wasn't synced
    // The background loop waits an hour before the next try.
    await ctx.service.scheduler.tick()
    expect(ctx.pub.jobs.isActive('insights-sync')).toBe(false)
    answer = null
    expect(await sync()).toMatchObject({ posts: 3, failed: 0, stopped: null })
  })

  it('a limit met while asking one metric at a time stops the run too', async () => {
    await posted(2)
    answer = (_p, metric) =>
      metric.includes(',') ? badMetric() : metaError(4, 'Application request limit reached')
    expect(await sync()).toMatchObject({ failed: 0, stopped: expect.stringContaining('rate limit') })
  })

  it('posts struck out by an older version are read again', async () => {
    await posted(2)
    ctx.pub.settings.set('app.insightsFailures', JSON.stringify({ '1:facebook': 3, '2:facebook': 3 }))
    expect(await sync()).toMatchObject({ posts: 2, failed: 0 })
    expect(ctx.pub.settings.get('app.insightsFailures')).toBeUndefined()
  })

  it('a post that refuses every metric doesn’t spoil the others', async () => {
    await posted(3)
    answer = (path) => (path.includes('fb-1/') ? badMetric() : null)
    expect(await sync()).toMatchObject({ posts: 3, failed: 1 })
    expect(ctx.pub.handle.sqlite.prepare('SELECT DISTINCT video_id FROM post_metrics').all()).toHaveLength(2)
  })

  it('a metric another post answered is still asked for', async () => {
    await posted(3)
    // The second post has no play count; the first and third do.
    answer = (path, metric) =>
      path.includes('fb-2/') && metric.includes('blue_reels_play_count') ? badMetric() : null
    await sync()
    const rows = ctx.pub.handle.sqlite
      .prepare('SELECT metrics FROM post_metrics WHERE video_id = 3')
      .all() as Array<{ metrics: string }>
    expect(JSON.parse(rows[0]!.metrics)).toHaveProperty('blue_reels_play_count')
  })
})
