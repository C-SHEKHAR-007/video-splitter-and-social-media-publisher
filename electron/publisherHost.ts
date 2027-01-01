import { join, relative, resolve, sep } from 'node:path'
import { BrowserWindow, Notification, shell, utilityProcess, type UtilityProcess } from 'electron'
import { IPC } from '@shared/ipc'
import type {
  CallResult,
  MainRequests,
  MainToPublisher,
  NotifyTarget,
  Overview,
  PublisherToMain,
  PublishingEvent,
  PublishingMethod,
  VideoDetail,
  VideoPage,
  VideoSummary,
} from '@shared/publishing'
import type { HistoryEventType, RunJob, RunManifest } from '@shared/workspace'
import { binaryPath } from './engine/binaries'
import { appendHistory, chosenWorkspace, projectDirOf, workspaceRoot } from './engine/workspace'
import { allowMediaPath, isVideoPath } from './mediaAccess'
import { openAt } from './openTarget'
import { setBusy } from './powerSave'

const HISTORY_TYPES: ReadonlySet<string> = new Set<HistoryEventType>([
  'publish-queued',
  'publish-scheduled',
  'published-facebook',
  'published-instagram',
  'publish-failed',
  'publish-skipped',
])
const CALL_TIMEOUT_MS = 120_000
const RESTART_DELAYS_MS = [1000, 3000, 10_000, 30_000]

type Pending = { resolve: (r: CallResult<unknown>) => void; timer: NodeJS.Timeout }

/**
 * Starts the publisher process (Electron utilityProcess), relays the window's calls to it and its
 * events to every window, writes its history entries into project files (main owns them), and
 * restarts it if it crashes.
 */
export class PublisherHost {
  private child: UtilityProcess | null = null
  private ready: Promise<void> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private restarts = 0
  private stopping = false
  private listeners = new Set<(e: PublishingEvent) => void>()
  private lastEvent: PublishingEvent | null = null
  private overview: Overview | null = null

  start(): void {
    if (this.child || this.stopping) return
    const child = utilityProcess.fork(join(__dirname, 'publisher.js'), [], {
      serviceName: 'Reel Studio publisher',
      stdio: 'inherit',
      env: {
        ...process.env,
        REEL_PUBLISHER_WORKSPACE: workspaceRoot(),
        // Chosen by the user, so it exists: a missing one waits for its disk instead of being made anew.
        REEL_CHOSEN_WORKSPACE: chosenWorkspace() ?? '',
        REEL_FFMPEG: binaryPath('ffmpeg'),
        REEL_FFPROBE: binaryPath('ffprobe'),
      },
    })
    this.child = child
    let markReady!: () => void
    this.ready = new Promise((r) => (markReady = r))
    child.on('message', (msg: PublisherToMain) => {
      if (msg.kind === 'ready') {
        this.restarts = 0
        markReady()
      } else this.onMessage(msg)
    })
    child.on('exit', (code) => {
      this.child = null
      this.ready = null
      // Calls waiting for "ready" go on (and find no publisher) instead of waiting forever.
      markReady()
      this.uploading.clear()
      setBusy('publishing', false)
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer)
        p.resolve({ ok: false, error: 'The publisher stopped; it restarts by itself. Try again.' })
        this.pending.delete(id)
      }
      if (this.stopping) return
      console.error(`[reel] publisher exited (${code}); restarting`)
      const delay = RESTART_DELAYS_MS[Math.min(this.restarts, RESTART_DELAYS_MS.length - 1)] ?? 30_000
      this.restarts += 1
      setTimeout(() => this.start(), delay)
    })
  }

  /** A call from the window (already validated in ipc.ts). */
  async call(method: PublishingMethod, params: unknown): Promise<CallResult<unknown>> {
    const result = await this.send({ kind: 'call', requestId: 0, method, params })
    if (result.ok) this.allowStreaming(method, result.value)
    if (result.ok && method === 'overview') this.overview = result.value as Overview
    return result
  }

  request<M extends keyof MainRequests>(method: M, params: MainRequests[M]): Promise<CallResult<unknown>> {
    return this.send({ kind: 'main', requestId: 0, method, params })
  }

  onEvent(fn: (e: PublishingEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** The most recent event (status strip, tray tooltip). */
  latest(): PublishingEvent | null {
    return this.lastEvent
  }

  /** The last overview that was read (the publisher may not be able to tell right now). */
  lastOverview(): Overview | null {
    return this.overview
  }

  /** ffmpeg was chosen or changed in the app: publishing uses the same one from now on. */
  async useMediaTools(): Promise<void> {
    // Starting now (or later), it gets them with its environment.
    if (!this.child) return
    const r = await this.request('setMediaTools', {
      ffmpeg: binaryPath('ffmpeg'),
      ffprobe: binaryPath('ffprobe'),
    })
    if (!r.ok) console.error('[reel] publisher media tools:', r.error)
  }

  /** A finished export part whose run asked for "After export". */
  partDone(runDir: string, manifest: RunManifest, job: RunJob, attempt = 0): void {
    if (!manifest.afterExport?.enabled) return
    const projectDir = projectDirOf(runDir)
    if (!projectDir) {
      // The workspace changed while this export ran: it isn't part of the open publishing data.
      console.error(`[reel] register part: ${runDir} is not in the current workspace; add it from History`)
      return
    }
    void this.request('registerExportPart', {
      projectDir,
      projectRel: relative(workspaceRoot(), projectDir),
      runDir,
      runId: relative(join(projectDir, 'exports'), runDir),
      projectName: manifest.projectName,
      part: {
        // The number the design shows ("Part 11/49"), even when only some parts were exported. Older
        // runs didn't record it: their number among the parts exported.
        index:
          job.partNumber ??
          [...manifest.jobs].sort((a, b) => a.partIndex - b.partIndex).findIndex((j) => j.id === job.id) + 1,
        total: job.partTotal ?? manifest.jobs.length,
        label: job.label,
        fileName: job.fileName,
        durationSec: job.durationSec,
      },
      afterExport: manifest.afterExport,
    }).then((r) => {
      if (r.ok) return
      // Publishing closed for a moment (restoring a backup, restarting): try again; registering twice is
      // harmless (the part is recognised).
      if (attempt < 20 && /starting|not open|not running|did not answer|stopped/i.test(r.error)) {
        setTimeout(() => this.partDone(runDir, manifest, job, attempt + 1), 3000)
        return
      }
      console.error('[reel] register part:', r.error)
    })
  }

  async setWorkspace(root: string): Promise<CallResult<unknown>> {
    const r = await this.request('setWorkspace', { root })
    if (r.ok) this.overview = null // another workspace's posts
    return r
  }

  async stop(): Promise<void> {
    this.stopping = true
    const child = this.child
    if (!child) return
    await Promise.race([
      this.send({ kind: 'main', requestId: 0, method: 'shutdown', params: {} }),
      new Promise((r) => setTimeout(r, 8000)),
    ])
    child.kill()
  }

  private async send(msg: MainToPublisher): Promise<CallResult<unknown>> {
    if (!this.child) this.start()
    await this.ready
    const child = this.child
    if (!child) return { ok: false, error: 'The publisher is not running.' }
    const requestId = this.nextId++
    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        resolvePromise({ ok: false, error: 'The publisher did not answer in time.' })
      }, CALL_TIMEOUT_MS)
      this.pending.set(requestId, { resolve: resolvePromise, timer })
      child.postMessage({ ...msg, requestId })
    })
  }

  private onMessage(msg: PublisherToMain): void {
    switch (msg.kind) {
      case 'result': {
        const p = this.pending.get(msg.requestId)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(msg.requestId)
        p.resolve(msg.result)
        return
      }
      case 'event':
        this.lastEvent = msg.event
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IPC.publishingEvent, msg.event)
        for (const l of this.listeners) l(msg.event)
        if (msg.event.type === 'notify') notify(msg.event.title, msg.event.body, msg.event.target)
        if (msg.event.type === 'job')
          this.trackUploads(msg.event.job.id, msg.event.job.kind, msg.event.job.status)
        return
      case 'history':
        void this.writeHistory(msg)
        return
      case 'data-problem':
        if (msg.error === null) return
        console.error(`[reel] publishing data: ${msg.error}`)
        notify(
          'Scheduled posts are on hold',
          `Reel Studio can’t open its publishing data and keeps trying. ${msg.error}`,
        )
        return
      case 'open-url':
        // Only the Facebook and Instagram login pages may be opened from the publisher.
        if (
          /^https:\/\/www\.facebook\.com\/v\d+\.\d+\/dialog\/oauth\?/.test(msg.url) ||
          /^https:\/\/www\.instagram\.com\/oauth\/authorize\?/.test(msg.url)
        )
          void shell.openExternal(msg.url)
        return
      case 'log':
        ;(msg.level === 'error' ? console.error : console.log)(`[publisher] ${msg.message}`)
        return
      default:
        return
    }
  }

  private readonly uploading = new Set<string>()

  /** While anything is being sent to Meta, the computer must not sleep (an upload would be cut off). */
  private trackUploads(id: string, kind: string, status: string): void {
    if (!['publish', 'instagram-cycle', 'reconcile'].includes(kind)) return
    if (status === 'running' || status === 'queued') this.uploading.add(id)
    else this.uploading.delete(id)
    setBusy('publishing', this.uploading.size > 0)
  }

  /** Publishing entries in a project's history.json; only for project folders inside the workspace. */
  private async writeHistory(msg: Extract<PublisherToMain, { kind: 'history' }>): Promise<void> {
    if (!HISTORY_TYPES.has(msg.type)) return
    const root = workspaceRoot()
    const dir = resolve(root, msg.project)
    if (!dir.startsWith(root + sep) || projectDirOf(dir) !== dir) return
    const run = msg.run ? resolve(dir, 'exports', msg.run) : undefined
    await appendHistory(dir, {
      type: msg.type as HistoryEventType,
      message: msg.message.slice(0, 500),
      ...(run && run.startsWith(join(dir, 'exports') + sep) ? { run } : {}),
    }).catch((err: unknown) => console.error('[reel] publishing history:', err))
  }

  /** The window may stream videos the publishing library returned to it, and nothing else (P14). */
  private allowStreaming(method: PublishingMethod, value: unknown): void {
    const allow = (v: VideoSummary | null | undefined) => {
      if (v?.filePath && isVideoPath(v.filePath)) allowMediaPath(v.filePath)
    }
    if (method === 'listVideos') for (const v of (value as VideoPage).items) allow(v)
    else if (method === 'getVideo' || method === 'updateVideo') allow(value as VideoDetail | null)
  }
}

/** Shown notifications, kept until closed: one that is garbage-collected loses its click. */
const shown = new Set<Notification>()

/** A desktop notification when the window isn't in front (the app shows a message itself otherwise). */
function notify(title: string, body: string, target?: NotifyTarget): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused || !Notification.isSupported()) return
  const n = new Notification({ title, body, silent: false })
  shown.add(n)
  n.on('click', () => {
    shown.delete(n)
    openAt(target ?? { screen: 'home' })
  })
  n.on('close', () => shown.delete(n))
  n.show()
  // Some notification servers never say "closed": let go after a day.
  setTimeout(() => shown.delete(n), 86_400_000).unref()
}

export const publisherHost = new PublisherHost()
