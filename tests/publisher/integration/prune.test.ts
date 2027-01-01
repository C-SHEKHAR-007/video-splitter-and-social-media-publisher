import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, type DbHandle } from '../../../electron/publisher/core/db/client.js'
import { pruneHistory, pruneNormalized } from '../../../electron/publisher/core/db/prune.js'
import { FacebookApiError } from '../../../electron/publisher/core/facebook/graph-client.js'
import { isOffline } from '../../../electron/publisher/core/facebook/errors.js'
import { azurePutFile, parseConnectionString } from '../../../electron/publisher/core/hosting/azure.js'
import { putFile } from '../../../electron/publisher/core/hosting/s3.js'
import { createLogger } from '../../../electron/publisher/core/utils/logger.js'
import { makeTempDir } from '../helpers.js'

const NOW = new Date('2027-01-01T00:00:00.000Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

describe('files and history that would grow forever', () => {
  const tmp = makeTempDir()
  let h: DbHandle | undefined
  afterEach(() => {
    h?.close()
    h = undefined
    tmp.cleanup()
    mkdirSync(tmp.dir, { recursive: true })
  })
  const count = (q: string) => (h!.sqlite.prepare(q).get() as { n: number }).n
  function open(videos: number) {
    h = openDatabase(':memory:')
    for (let i = 1; i <= videos; i++)
      h.sqlite
        .prepare(
          'INSERT INTO videos (file_hash, file_path, filename, file_size, file_mtime, finish_sent_at) VALUES (?, ?, ?, 1, 1, ?)',
        )
        .run(`${i}`.repeat(64), `/v${i}.mp4`, `v${i}.mp4`, daysAgo(1))
  }

  it('old upload steps and "still processing" notes go; recent ones, outcomes and the limits stay', () => {
    open(1)
    const step = h!.sqlite.prepare(
      "INSERT INTO publish_attempts (video_id, step, started_at) VALUES (1, 'RECONCILE', ?)",
    )
    for (let i = 0; i < 50; i++) step.run(daysAgo(200))
    for (let i = 0; i < 10; i++) step.run(daysAgo(10))
    const note = h!.sqlite.prepare(
      "INSERT INTO audit_events (at, actor, action, message) VALUES (?, 'you', ?, '')",
    )
    for (const action of ['processing', 'unknown', 'failed', 'published', 'edited']) {
      note.run(daysAgo(400), action)
      note.run(daysAgo(5), action)
    }
    pruneHistory(h!.db, NOW)
    expect(count('SELECT count(*) n FROM publish_attempts')).toBe(30)
    expect(count(`SELECT count(*) n FROM publish_attempts WHERE started_at > '${daysAgo(90)}'`)).toBe(10)
    expect(count('SELECT count(*) n FROM audit_events')).toBe(8)
    expect(count('SELECT count(*) n FROM videos WHERE finish_sent_at IS NOT NULL')).toBe(1)
  })

  it('a re-encoded copy goes a week after its post went live, never before', () => {
    open(3)
    const post = h!.sqlite.prepare(
      "INSERT INTO platform_posts (video_id, platform, state, published_at) VALUES (?, 'instagram', ?, ?)",
    )
    post.run(1, 'PUBLISHED', daysAgo(8))
    post.run(2, 'PUBLISHED', daysAgo(2))
    post.run(3, 'READY', null)
    mkdirSync(tmp.dir, { recursive: true })
    const file = (i: number) => join(tmp.dir, `${`${i}`.repeat(16)}.instagram.mp4`)
    for (const i of [1, 2, 3]) writeFileSync(file(i), 'x')
    expect(pruneNormalized(h!.db, tmp.dir, NOW)).toBe(1)
    expect([1, 2, 3].map((i) => existsSync(file(i)))).toEqual([false, true, true])
  })

  it('the log keeps one full file besides the current one', () => {
    const file = join(tmp.dir, 'logs', 'publisher.log')
    const log = createLogger({ level: 'info', file, maxBytes: 500 })
    for (let i = 0; i < 40; i++) log.info(`line ${i}`)
    expect(readFileSync(file, 'utf8')).toContain('line 39')
    expect(readFileSync(file, 'utf8').length).toBeLessThan(800)
    expect(readFileSync(`${file}.1`, 'utf8').length).toBeLessThan(800)
  })

  it('a storage upload without a connection counts as offline, as Meta’s calls do', async () => {
    const file = join(tmp.dir, 'v.mp4')
    writeFileSync(file, 'x')
    const fetch = (async () => {
      throw new TypeError('fetch failed')
    }) as typeof globalThis.fetch
    const s3 = {
      endpoint: 'https://s.test',
      region: 'auto',
      bucket: 'b',
      accessKeyId: 'a',
      secretAccessKey: 's',
    }
    const azure = parseConnectionString('AccountName=acc;AccountKey=a2V5', 'videos')
    for (const upload of [
      putFile(s3, 'reel-studio/x.mp4', file, { fetch }),
      azurePutFile(azure, 'reel-studio/x.mp4', file, { fetch }),
    ]) {
      const err = await upload.catch((e: unknown) => e)
      expect(err).toBeInstanceOf(FacebookApiError)
      expect(isOffline(err)).toBe(true)
    }
  })
})
