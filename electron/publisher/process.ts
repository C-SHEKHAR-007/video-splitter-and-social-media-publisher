// The publisher process (Electron utilityProcess): the publishing engine, its jobs and its scheduler,
// away from the window and the export queue. Main starts it, talks to it over parentPort, and
// restarts it if it crashes.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { MainRequests, MainToPublisher, PublisherToMain } from '@shared/publishing'
import { MOCK_PUBLISHING_DIR } from './core/config/paths.js'
import { FileTokenStore } from './core/facebook/token-store.js'
import { createMockMeta } from './app/mock-meta.js'
import { PublishingService, type ServiceOptions } from './app/service.js'
import { WorkspaceOpener } from './app/workspace-opener.js'
import { setMediaBinaries } from './core/media/binaries.js'

// A stray failure (work finishing after the data closed for a restore or quit) is logged; it must not
// take the publisher down mid-reply.
process.on('unhandledRejection', (err) => console.error('[publisher] unhandled:', err))

const port = process.parentPort
const send = (msg: PublisherToMain) => port.postMessage(msg)
const mock = process.env['REEL_MOCK_META'] === '1'
const meta = mock ? createMockMeta() : null
/** Mock Meta only: the publisher's clock runs this far ahead (tests make planned posts overdue). */
const clockOffsetMs = mock ? Number(process.env['REEL_MOCK_CLOCK_OFFSET_MS'] ?? 0) || 0 : 0

let service: PublishingService | null = null
let unsubscribe: (() => void) | null = null

function openData(root: string): void {
  // A workspace the user chose exists; missing, its disk isn't there yet. Making the folder would start
  // empty publishing data in its place.
  if (root === process.env['REEL_CHOSEN_WORKSPACE'] && !existsSync(root))
    throw new Error(`The workspace folder isn't there: ${root}. Is its disk connected?`)
  const options: ServiceOptions = {
    workspaceRoot: root,
    ffmpeg: process.env['REEL_FFMPEG'],
    ffprobe: process.env['REEL_FFPROBE'],
    toMain: send,
    scheduler: process.env['REEL_PUBLISHER_NO_SCHEDULER'] !== '1',
    purgeMockLeftovers: !mock,
    // Restoring a backup: the data is closed, swapped, and opened again (also when the swap failed).
    reopen: async (swap) => {
      await close()
      try {
        await swap()
      } finally {
        try {
          opener.open(root)
        } catch {
          // Told below, and tried again.
        }
      }
      // The data didn't open again: say so (a restore isn't "done" then).
      if (opener.error) throw new Error(`Publishing could not open its data again: ${opener.error}`)
    },
    ...(meta
      ? {
          // Mock Meta never touches the real publishing data, settings or keychain.
          publishingDir: MOCK_PUBLISHING_DIR,
          fetch: meta.fetch,
          openUrl: meta.openUrl,
          tokenStore: new FileTokenStore(join(root, MOCK_PUBLISHING_DIR, 'credentials.json')),
          ...(clockOffsetMs ? { now: () => new Date(Date.now() + clockOffsetMs) } : {}),
          timing: { pollIntervalMs: 300, processingWaitMs: 20_000, postNowWaitS: 20, backoffMs: [200, 400] },
        }
      : {}),
  }
  service = new PublishingService(options)
  if (meta && !service.pub.config().facebook.appId)
    service.pub.settings.update({ FACEBOOK_APP_ID: '1111' }, 'mock-app-secret')
  unsubscribe = service.pub.events.subscribe((event) => send({ kind: 'event', event }))
  send({ kind: 'log', level: 'info', message: `publisher ready for ${root}${mock ? ' (mock Meta)' : ''}` })
}

/** Opens the data, and goes on trying when it can't be: scheduled posts depend on it. */
const opener = new WorkspaceOpener(openData, (error) => {
  send({ kind: 'data-problem', error })
  // Open after all: screens that showed the problem load again.
  if (error === null) {
    service?.pub.emit({ type: 'settings' })
    service?.pub.emit({ type: 'overview' })
  }
})

async function close(): Promise<void> {
  opener.stop()
  unsubscribe?.()
  unsubscribe = null
  await service?.shutdown()
  service = null
}

port.on('message', (e: { data: MainToPublisher }) => {
  const msg = e.data
  void (async () => {
    if (msg.kind === 'call') {
      const result = service
        ? await service.call(msg.method, msg.params)
        : {
            ok: false as const,
            error: opener.error
              ? `Publishing could not open its data: ${opener.error}`
              : 'Publishing is starting, try again in a moment.',
          }
      send({ kind: 'result', requestId: msg.requestId, result })
      return
    }
    try {
      if (msg.method === 'setWorkspace') {
        const { root } = msg.params as MainRequests['setWorkspace']
        await close()
        opener.open(root)
        send({ kind: 'result', requestId: msg.requestId, result: { ok: true, value: null } })
        return
      }
      if (msg.method === 'setMediaTools') {
        const { ffmpeg, ffprobe } = msg.params as MainRequests['setMediaTools']
        // For the open data now, and for data opened later.
        process.env['REEL_FFMPEG'] = ffmpeg
        process.env['REEL_FFPROBE'] = ffprobe
        setMediaBinaries({ ffmpeg, ffprobe })
        send({ kind: 'result', requestId: msg.requestId, result: { ok: true, value: null } })
        return
      }
      if (msg.method === 'shutdown') {
        await close()
        send({ kind: 'result', requestId: msg.requestId, result: { ok: true, value: null } })
        process.exit(0)
      }
      const result = service
        ? await service.main(msg.method, msg.params as never)
        : { ok: false as const, error: 'Publishing is not open.' }
      send({ kind: 'result', requestId: msg.requestId, result })
    } catch (err) {
      send({ kind: 'result', requestId: msg.requestId, result: { ok: false, error: (err as Error).message } })
    }
  })()
})

const root = process.env['REEL_PUBLISHER_WORKSPACE']
try {
  if (root) opener.open(root)
  send({ kind: 'ready' })
} catch (err) {
  send({
    kind: 'log',
    level: 'error',
    message: `publisher could not open ${root ?? '?'}: ${(err as Error).message}`,
  })
  send({ kind: 'ready' })
}
