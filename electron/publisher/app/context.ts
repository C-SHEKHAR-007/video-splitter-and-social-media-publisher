import { existsSync, mkdirSync } from 'node:fs'
import type { NotifyTarget, PublisherToMain, PublishingEventBody } from '@shared/publishing'
import { publishingPaths, type PublishingPaths } from '../core/config/paths.js'
import type { AppConfig } from '../core/config/env.js'
import { getAppState } from '../core/db/app-state.js'
import { openDatabase, type Db, type DbHandle } from '../core/db/client.js'
import { auditEvents, type Video } from '../core/db/schema.js'
import type { AppCredentials } from '../core/facebook/auth-service.js'
import { resolvePageCredentials, type PageCredentials } from '../core/facebook/credentials.js'
import { GraphClient } from '../core/facebook/graph-client.js'
import { createTokenStore, type TokenKey, type TokenStore } from '../core/facebook/token-store.js'
import { storedInstagramAccount } from '../core/instagram/connect-service.js'
import { IG_GRAPH_HOST } from '../core/instagram/ig-login.js'
import { directDeps, instagramMode, pageHosting } from './instagram-direct.js'
import type { InstagramDeps } from '../core/instagram/publisher.js'
import { ffprobe, type Probe } from '../core/media/ffprobe.js'
import { setMediaBinaries } from '../core/media/binaries.js'
import { leaseOwner } from '../core/publisher/lease.js'
import type { PublisherDeps } from '../core/publisher/publisher.js'
import { UserError } from '../core/utils/errors.js'
import { createLogger, type Logger } from '../core/utils/logger.js'
import { EventLog } from './events.js'
import { JobRunner } from './jobs.js'
import { SettingsStore } from './settings-store.js'

export type Actor = 'you' | 'scheduler' | 'import' | 'export'

/** Everything injectable, so tests run on a temp workspace with a fake Graph API and no keychain. */
export interface PublisherOptions {
  workspaceRoot: string
  /** Folder in the workspace for the publishing data (default `publishing`; mock Meta uses its own). */
  publishingDir?: string
  tokenStore?: TokenStore
  /** Replaces the network (mock Meta mode and tests). */
  fetch?: typeof fetch
  /** Opens the Facebook login page in the browser (main does it; mock Meta answers it). */
  openUrl?: (url: string) => Promise<boolean>
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  ffmpeg?: string
  ffprobe?: string
  probe?: Probe
  normalize?: InstagramDeps['normalize']
  hash?: (file: string) => Promise<string>
  /** Messages for main: history entries, notifications, open-url, log lines. */
  toMain?: (msg: PublisherToMain) => void
  timing?: {
    pollIntervalMs?: number
    processingWaitMs?: number
    backoffMs?: number[]
    /** Seconds to wait for Facebook to finish processing a "post now" video. */
    postNowWaitS?: number
    loginTimeoutMs?: number
  }
  logger?: Logger
  /** Login callback port instead of FACEBOOK_OAUTH_PORT (tests use 0: any free port). */
  oauthPort?: number
}

/** The logins that must be somewhere: the connected Page's token and a direct Instagram login. */
function connectedLogins(db: Db): TokenKey[] {
  const pageId = getAppState(db, 'page_id')
  return [
    ...(pageId ? [`page:${pageId}` as const] : []),
    ...(getAppState(db, 'instagram_user_id') && getAppState(db, 'instagram_login') === 'direct'
      ? ['instagram-user' as const]
      : []),
  ]
}

/** The open publishing data of one workspace, and the helpers every part of the service shares. */
export class Publisher {
  readonly paths: PublishingPaths
  readonly handle: DbHandle
  readonly db: Db
  readonly store: TokenStore
  readonly settings: SettingsStore
  readonly events: EventLog
  readonly jobs: JobRunner
  readonly logger: Logger
  readonly now: () => Date
  readonly sleep: (ms: number) => Promise<void>
  readonly probe: Probe
  readonly owner = leaseOwner()
  private overviewTimer: NodeJS.Timeout | undefined

  constructor(readonly opts: PublisherOptions) {
    this.paths = publishingPaths(opts.workspaceRoot, opts.publishingDir)
    for (const dir of [
      this.paths.root,
      this.paths.media,
      this.paths.normalized,
      this.paths.logs,
      this.paths.backups,
    ])
      mkdirSync(dir, { recursive: true })
    if (opts.ffmpeg && opts.ffprobe) setMediaBinaries({ ffmpeg: opts.ffmpeg, ffprobe: opts.ffprobe })
    const fresh = !existsSync(this.paths.db)
    this.handle = openDatabase(this.paths.db)
    this.db = this.handle.db
    this.store =
      opts.tokenStore ?? createTokenStore(this.paths.credentialsFile, () => connectedLogins(this.db))
    this.settings = new SettingsStore(this.db, this.store)
    this.settings.fixTimezone(fresh)
    this.now = opts.now ?? (() => new Date())
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.probe = opts.probe ?? ffprobe
    this.logger =
      opts.logger ?? createLogger({ level: this.settings.config().logLevel, file: this.paths.logFile })
    this.events = new EventLog(this.db, this.now)
    this.jobs = new JobRunner(this.db, this.events, this.now)
  }

  config(): AppConfig {
    return this.settings.config()
  }

  /** "Fri 23 Oct, 09:00" in the publishing timezone, for messages people read (history, activity). */
  when(iso: string | Date | null | undefined): string {
    if (!iso) return 'an unknown time'
    const date = typeof iso === 'string' ? new Date(iso) : iso
    if (Number.isNaN(date.getTime())) return String(iso)
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: this.config().publishing.timezone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  }

  client(): GraphClient {
    const fb = this.config().facebook
    return new GraphClient({ version: fb.graphApiVersion, appSecret: fb.appSecret, fetch: this.opts.fetch })
  }

  appCredentials(): AppCredentials {
    const { appId, appSecret, graphApiVersion } = this.config().facebook
    if (!appId || !appSecret)
      throw new UserError('Set the Meta app ID and app secret first (Settings → Publishing).')
    return { appId, appSecret, graphApiVersion }
  }

  page(): PageCredentials | undefined {
    try {
      return resolvePageCredentials(this.config(), this.db, this.store)
    } catch {
      return undefined // keychain locked or unavailable
    }
  }

  /** The connected logins are in a keyring that is locked or not ready; it is asked again by itself. */
  keyringLocked(): boolean {
    return this.store.locked?.() ?? false
  }

  requirePage(): PageCredentials {
    const page = this.page()
    if (!page) throw new UserError('No Facebook Page connected (Facebook screen → Connect with Facebook).')
    return page
  }

  publisherDeps(wait: { now: number; scheduled: number }): PublisherDeps {
    const page = this.requirePage()
    const t = this.opts.timing ?? {}
    return {
      db: this.db,
      client: this.client(),
      page: { id: page.pageId, token: page.token },
      owner: this.owner,
      now: this.now,
      sleep: this.sleep,
      logger: this.logger,
      maxRetries: this.config().publishing.maxRetries,
      backoffMs: t.backoffMs,
      pollTimeoutMs: wait.now * 1000,
      scheduledPollTimeoutMs: wait.scheduled * 1000,
      pollIntervalMs: t.pollIntervalMs ?? 5000,
      hash: this.opts.hash,
    }
  }

  instagramDeps(): InstagramDeps {
    const acct = storedInstagramAccount(this.db)
    if (!acct) throw new UserError('Instagram is not connected (Instagram screen → Connect).')
    const t = this.opts.timing ?? {}
    // Direct login: its own token on graph.instagram.com, videos by URL through the user's storage.
    // Page-linked: the Page token on graph.facebook.com, bytes uploaded straight to Instagram; Reels
    // over 90 s by URL through the storage when it is set up (bytes stop at 90 s).
    const direct = instagramMode(this) === 'direct'
    const conn = direct
      ? {
          ...directDeps(this),
          client: new GraphClient({
            version: this.config().facebook.graphApiVersion,
            host: IG_GRAPH_HOST,
            fetch: this.opts.fetch,
          }),
        }
      : { token: this.requirePage().token, client: this.client(), hosting: pageHosting(this) }
    return {
      db: this.db,
      ...conn,
      igUserId: acct.igUserId,
      owner: this.owner,
      now: this.now,
      sleep: this.sleep,
      logger: this.logger,
      maxRetries: this.config().publishing.maxRetries,
      backoffMs: t.backoffMs,
      normalizedDir: this.paths.normalized,
      normalize: this.opts.normalize,
      processingWaitMs: t.processingWaitMs ?? 3 * 60_000,
      pollIntervalMs: t.pollIntervalMs ?? 10_000,
    }
  }

  emit(body: PublishingEventBody): void {
    this.events.emit(body)
  }

  /** Videos changed: the window refreshes those rows, and (batched) the overview. */
  videosChanged(ids: number[]): void {
    if (ids.length) this.emit({ type: 'videos', ids: [...new Set(ids)].slice(0, 500) })
    if (this.overviewTimer) return
    this.overviewTimer = setTimeout(() => {
      this.overviewTimer = undefined
      this.emit({ type: 'overview' })
    }, 200)
    this.overviewTimer.unref?.()
  }

  audit(
    actor: Actor,
    action: string,
    message: string,
    extra: { videoId?: number | null; platform?: string | null } = {},
  ): void {
    this.db
      .insert(auditEvents)
      .values({
        at: this.now().toISOString(),
        actor,
        action,
        message,
        videoId: extra.videoId ?? null,
        platform: extra.platform ?? null,
      })
      .run()
  }

  /** Adds an entry to the project's history.json (main owns project files and writes it). */
  history(video: Pick<Video, 'sourceProject' | 'sourceRun'>, type: string, message: string): void {
    if (!video.sourceProject) return
    this.opts.toMain?.({
      kind: 'history',
      project: video.sourceProject,
      type,
      message,
      run: video.sourceRun ?? undefined,
    })
  }

  notify(
    title: string,
    body: string,
    level: 'info' | 'warn' | 'error' = 'info',
    target?: NotifyTarget,
  ): void {
    this.emit({ type: 'notify', title, body, level, ...(target ? { target } : {}) })
  }

  openUrl(url: string): Promise<boolean> {
    if (this.opts.openUrl) return this.opts.openUrl(url)
    this.opts.toMain?.({ kind: 'open-url', url })
    return Promise.resolve(Boolean(this.opts.toMain))
  }

  close(): void {
    if (this.overviewTimer) clearTimeout(this.overviewTimer)
    this.handle.close()
  }
}
