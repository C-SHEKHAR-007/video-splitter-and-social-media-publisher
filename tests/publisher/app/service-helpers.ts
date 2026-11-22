import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  PublisherToMain,
  PublishingEvent,
  PublishingMethod,
  PublishingParams,
  PublishingResults,
} from '@shared/publishing'
import { createMockMeta } from '../../../electron/publisher/app/mock-meta.js'
import { PublishingService, type ServiceOptions } from '../../../electron/publisher/app/service.js'
import { MemoryTokenStore } from '../../../electron/publisher/core/facebook/token-store.js'
import { mediaInfo } from '../fixtures/factories.js'
import { makeTempDir } from '../helpers.js'

/**
 * A publishing service on a throwaway workspace: mock Meta (no network), tokens in memory (never the
 * keychain), probe faked, instant sleeps.
 */
export function makeService(
  over: Partial<ServiceOptions> = {},
  metaOpts: Parameters<typeof createMockMeta>[0] = {},
) {
  const tmp = makeTempDir()
  const meta = createMockMeta({ latencyMs: 0, ...metaOpts })
  const toMain: PublisherToMain[] = []
  const store = new MemoryTokenStore()
  const opts: ServiceOptions = {
    workspaceRoot: tmp.dir,
    tokenStore: store,
    fetch: meta.fetch,
    openUrl: meta.openUrl,
    probe: async () => mediaInfo(),
    sleep: async () => undefined,
    toMain: (m) => toMain.push(m),
    oauthPort: 0,
    timing: {
      pollIntervalMs: 1,
      processingWaitMs: 1000,
      postNowWaitS: 1,
      backoffMs: [1, 1],
      loginTimeoutMs: 10_000,
    },
    reopen: async (swap) => {
      await service.shutdown()
      try {
        await swap()
      } finally {
        service = new PublishingService(opts)
        service.pub.events.subscribe((e) => events.push(e))
      }
    },
    ...over,
  }
  let service = new PublishingService(opts)
  const events: PublishingEvent[] = []
  service.pub.events.subscribe((e) => events.push(e))

  async function call<M extends PublishingMethod>(
    method: M,
    params: PublishingParams<M>,
  ): Promise<PublishingResults[M]> {
    const r = await service.call(method, params)
    if (!r.ok) throw new Error(r.error)
    return r.value as PublishingResults[M]
  }

  /** A run folder with part files (the bytes are uploaded to mock Meta; probe is faked). */
  function exportRun(project: string, run: string, parts: number): string {
    const runDir = join(tmp.dir, 'projects', project, 'exports', run)
    mkdirSync(runDir, { recursive: true })
    for (let i = 1; i <= parts; i++)
      writeFileSync(join(runDir, `part-${i}.mp4`), `video ${project} ${run} ${i}`)
    return runDir
  }

  async function connect(): Promise<void> {
    await call('updateSettings', { values: { FACEBOOK_APP_ID: '1111' }, appSecret: 'app-secret' })
    await call('connectFacebook', { withInstagram: true, withAnalytics: false })
    await service.login.settled()
    const state = service.login.current()
    if (state.state !== 'done') throw new Error(`login ended in ${JSON.stringify(state)}`)
  }

  return {
    get service() {
      return service
    },
    get pub() {
      return service.pub
    },
    dir: tmp.dir,
    meta,
    store,
    toMain,
    events,
    call,
    exportRun,
    connect,
    /** Closes and opens the same workspace again, like an app restart. */
    async restart(extra: Partial<ServiceOptions> = {}) {
      await service.shutdown()
      service = new PublishingService({ ...opts, ...extra })
      service.pub.events.subscribe((e) => events.push(e))
    },
    async cleanup() {
      await service.shutdown().catch(() => undefined)
      tmp.cleanup()
    },
  }
}
