import { afterEach, describe, expect, it } from 'vitest'
import { MOCK_AZURE } from '../../../electron/publisher/app/mock-azure.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeService } from './service-helpers.js'

/*
 * Instagram Reels over 90 s: bytes uploaded straight to Instagram stop at 90 s, so with video storage set
 * up (here Azure) longer Reels go by link, up to 15 min; shorter ones keep the direct upload.
 */
describe('Instagram: long Reels through video storage (Page-linked login)', () => {
  let ctx: ReturnType<typeof makeService>
  afterEach(async () => ctx?.cleanup())

  // part-2 is a 3-minute video; every other part is 30 s.
  const service = () =>
    makeService({
      probe: async (path: string) => mediaInfo({ durationS: path.endsWith('part-2.mp4') ? 180 : 30 }),
    })

  async function registerParts(total: number) {
    const runDir = ctx.exportRun('Chef', 'run-1', total)
    for (let part = 1; part <= total; part++) {
      const r = await ctx.service.main('registerExportPart', {
        projectDir: `${ctx.dir}/projects/Chef`,
        projectRel: 'projects/Chef',
        runDir,
        runId: 'run-1',
        projectName: 'Chef',
        part: { index: part, total, label: `Part ${part}`, fileName: `part-${part}.mp4`, durationSec: 30 },
        afterExport: null,
      })
      if (!r.ok) throw new Error(r.error)
      await ctx.pub.jobs.wait((r.value as { jobId: string }).jobId)
    }
    return (await ctx.call('listVideos', {})).items.sort((a, b) => a.filename.localeCompare(b.filename))
  }

  async function saveAzure(container = 'inspection-audit-files') {
    return ctx.call('saveInstagramDirect', {
      storage: {
        provider: 'azure',
        azureConnectionString: MOCK_AZURE.connectionString,
        azureContainer: container,
      },
    })
  }

  async function postNow(v: { id: number; version: number }, caption: string) {
    await ctx.call('updateVideo', {
      id: v.id,
      version: v.version,
      patch: { caption, instagram: { action: 'POST_NOW' } },
    })
  }

  async function runCycles(n = 2) {
    for (let i = 0; i < n; i++) {
      const { jobId } = await ctx.call('instagramRunCycle', {})
      await ctx.pub.jobs.wait(jobId)
    }
  }

  it('without storage, Instagram stops at 90 s and says how to go further', async () => {
    ctx = service()
    await ctx.connect()
    expect((await ctx.call('accounts', {})).instagram).toMatchObject({ via: 'page', maxSeconds: 90 })
    const [, long] = await registerParts(2)
    const plan = await ctx.call('instagramSchedule', { apply: false, ids: [long!.id] })
    expect(plan.rows).toEqual([])
    expect(plan.skipped.find((s) => s.videoId === long!.id)?.reason).toMatch(
      /longer Reels need video storage/,
    )
    await expect(postNow(long!, 'Long')).rejects.toThrow(/Not possible on Instagram/)
  })

  it('with Azure storage, a 3-minute Reel goes by link and a 30 s one is still uploaded directly', async () => {
    ctx = service()
    await ctx.connect()
    const saved = await saveAzure()
    expect(saved.ok).toBe(true)
    expect(saved.view.storage).toMatchObject({
      provider: 'azure',
      azureAccount: 'mockreel',
      azureContainer: 'inspection-audit-files',
      azureConnectionSet: true,
      ready: true,
    })
    // The connection string stays in the keychain: never in the view.
    expect(JSON.stringify(saved.view)).not.toContain(MOCK_AZURE.key)
    expect(ctx.store.get('storage-azure-connection')).toBe(MOCK_AZURE.connectionString)
    expect(await ctx.call('testStorage', {})).toMatchObject({ ok: true })
    expect(ctx.meta.azure.blobs.size).toBe(0) // the test file is removed again
    expect((await ctx.call('accounts', {})).instagram).toMatchObject({ via: 'page', maxSeconds: 15 * 60 })

    // Someone else's file in the shared container: never touched.
    ctx.meta.azure.blobs.set('audits/report.pdf', { data: Buffer.from('keep'), modified: new Date(0) })

    const [short, long] = await registerParts(2)
    const plan = await ctx.call('instagramSchedule', { apply: false, ids: [short!.id, long!.id] })
    expect(plan.skipped).toEqual([])
    expect(plan.rows.map((r) => r.videoId).sort()).toEqual([short!.id, long!.id].sort())
    // Both may go out in the same cycle (no gap between posts here).
    await ctx.call('updateSettings', { values: { MIN_UPLOAD_GAP_SECONDS: '0' } })
    await postNow(short!, 'Short one')
    await postNow(long!, 'Long one')
    await runCycles()

    expect((await ctx.call('instagramStatus', {})).counts.PUBLISHED).toBe(2)
    // Only the long one went by link: an Azure read-only link with a signature.
    expect(ctx.meta.fetchedVideoUrls).toHaveLength(1)
    const link = new URL(ctx.meta.fetchedVideoUrls[0]!)
    expect(link.host).toBe('mockreel.blob.core.windows.net')
    expect(link.pathname).toMatch(
      /^\/inspection-audit-files\/reel-studio\/reel-studio-ig-\d+-[0-9a-f]+\.mp4$/,
    )
    expect(link.searchParams.get('sp')).toBe('r')
    expect(link.searchParams.get('sig')).toBeTruthy()
    // Instagram has it: the copy is gone; the other file is still there.
    expect([...ctx.meta.azure.blobs.keys()]).toEqual(['audits/report.pdf'])
    // The short one was uploaded as bytes (a resumable container that received data).
    const byBytes = [...ctx.meta.containers.values()].filter((c) => c.fileSize > 1)
    expect(byBytes).toHaveLength(1)
  })

  it('storage that refuses the upload (a changed key) fails the post instead of publishing', async () => {
    ctx = service()
    await ctx.connect()
    await saveAzure()
    const [, long] = await registerParts(2)
    // The account key changes after saving: uploads and links no longer work.
    ctx.store.set(
      'storage-azure-connection',
      MOCK_AZURE.connectionString.replace(MOCK_AZURE.key, Buffer.alloc(32, 9).toString('base64')),
    )
    await postNow(long!, 'Long one')
    await runCycles()
    const status = await ctx.call('instagramStatus', {})
    expect(status.counts.PUBLISHED ?? 0).toBe(0)
    expect(ctx.meta.media).toHaveLength(0)
  })

  it('sweeps its own leftovers older than a day, and reports what it holds', async () => {
    ctx = service()
    await ctx.connect()
    await saveAzure()
    const old = new Date(Date.now() - 2 * 86_400_000)
    ctx.meta.azure.blobs.set('reel-studio/reel-studio-ig-99-aaaa.mp4', {
      data: Buffer.alloc(500),
      modified: old,
    })
    ctx.meta.azure.blobs.set('reel-studio/reel-studio-ig-98-bbbb.mp4', {
      data: Buffer.alloc(300),
      modified: new Date(),
    })
    ctx.meta.azure.blobs.set('reel-studio/someone-elses.mp4', { data: Buffer.alloc(10), modified: old })
    ctx.meta.azure.blobs.set('other/reel-studio-ig-1.mp4', { data: Buffer.alloc(10), modified: old })

    expect(await ctx.call('storageUsage', { clean: false })).toEqual({
      count: 2,
      bytes: 800,
      removed: 0,
      error: null,
    })
    await runCycles(1)
    expect([...ctx.meta.azure.blobs.keys()].sort()).toEqual([
      'other/reel-studio-ig-1.mp4',
      'reel-studio/reel-studio-ig-98-bbbb.mp4',
      'reel-studio/someone-elses.mp4',
    ])
    expect(await ctx.call('storageUsage', { clean: false })).toMatchObject({ count: 1, bytes: 300 })
  })

  it('refuses a connection string without an account key, or a bad container name', async () => {
    ctx = service()
    const noKey = await ctx.call('saveInstagramDirect', {
      storage: {
        provider: 'azure',
        azureConnectionString: 'AccountName=x;SharedAccessSignature=sv=1',
        azureContainer: 'media',
      },
    })
    expect(noKey).toMatchObject({ ok: false, problems: [expect.stringMatching(/AccountKey/)] })
    const badName = await ctx.call('saveInstagramDirect', {
      storage: {
        provider: 'azure',
        azureConnectionString: MOCK_AZURE.connectionString,
        azureContainer: 'Bad_Name',
      },
    })
    expect(badName.ok).toBe(false)
    expect(ctx.store.get('storage-azure-connection')).toBeUndefined()
  })
})
