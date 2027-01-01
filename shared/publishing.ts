// Publishing (Facebook and Instagram) — the contract between the window, main and the publisher
// process (docs/PLAN.md revision 6). Plain data only: the renderer never sees a token.
//
//   window ── platform.publishing.call(method, params) ──► main (validates) ──► publisher process (validates)
//   window ◄── platform.onPublishingEvent(event) ───────── main ◄──────────── publisher process
import { z } from 'zod'

// ---------------------------------------------------------------------------------------------- enums

export const VIDEO_STATES = [
  'NEW',
  'READY',
  'HELD',
  'UPLOADING',
  'FINISHING',
  'PROCESSING',
  'SCHEDULED',
  'PUBLISHED',
  'DRAFT',
  'FAILED',
  'SKIPPED',
] as const
export type VideoState = (typeof VIDEO_STATES)[number]

export const POST_STATES = [
  'NEW',
  'READY',
  'HELD',
  'UPLOADING',
  'UPLOADED',
  'PUBLISHING',
  'PUBLISHED',
  'FAILED',
  'SKIPPED',
] as const
export type PostState = (typeof POST_STATES)[number]

export const ACTIONS = ['POST_NOW', 'SCHEDULE', 'SKIP'] as const
export type PublishAction = (typeof ACTIONS)[number]

export const PUBLISH_TARGETS = ['REEL', 'VIDEO'] as const
export type PublishTarget = (typeof PUBLISH_TARGETS)[number]

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export type SocialPlatform = 'facebook' | 'instagram'

/** States that mean "handed to Meta": the row can't be edited any more. */
export const SUBMITTED_VIDEO_STATES: readonly VideoState[] = [
  'UPLOADING',
  'FINISHING',
  'PROCESSING',
  'SCHEDULED',
  'PUBLISHED',
  'DRAFT',
]
export const SUBMITTED_POST_STATES: readonly PostState[] = [
  'UPLOADING',
  'UPLOADED',
  'PUBLISHING',
  'PUBLISHED',
]

// ---------------------------------------------------------------------------------------------- data

export interface VideoSource {
  /** Project folder, relative to the workspace root. */
  project: string
  run: string
  part: number
  total: number
  label: string | null
}

export interface InstagramPostView {
  id: number
  state: PostState
  action: PublishAction | null
  scheduledAt: string | null
  permalink: string | null
  publishedAt: string | null
  lastError: string | null
  version: number
  /** Its time passed and it isn't posted: it waits for a catch-up decision. */
  overdue: boolean
  /** It may be live already (see VideoSummary.lost). */
  lost: boolean
}

/** Auto-schedule orders; posts go out in the chosen order, Reels and Page videos alike. */
export const SCHEDULE_ORDERS = ['filename', 'filename-desc', 'id', 'duration', 'random'] as const
export type ScheduleOrder = (typeof SCHEDULE_ORDERS)[number]

/**
 * Instagram takes Reels up to 90 s as uploaded bytes; longer ones only by link, through the person's
 * video storage (up to 15 min). Without storage, longer videos go to Facebook only.
 * The limit in force is AccountsView.instagram.maxSeconds.
 */
export const INSTAGRAM_MAX_SECONDS = 90
export const INSTAGRAM_LINK_MAX_SECONDS = 15 * 60

export interface VideoSummary {
  id: number
  filename: string
  filePath: string
  fileExists: boolean
  durationS: number | null
  width: number | null
  height: number | null
  state: VideoState
  target: PublishTarget
  action: PublishAction | null
  scheduledAt: string | null
  caption: string | null
  hashtags: string[]
  title: string | null
  isAiGenerated: boolean
  specOk: boolean | null
  lastError: string | null
  fbPermalink: string | null
  publishedAt: string | null
  instagram: InstagramPostView | null
  source: VideoSource | null
  instagramReady: boolean
  /** The Instagram cover frame, ms from the start (null: Instagram picks one). */
  coverOffsetMs: number | null
  version: number
  createdAt: string
  /**
   * Facebook: its time passed and it isn't live. Never sent (READY, HELD, a stopped upload), or sent and
   * still not confirmed (SCHEDULED).
   */
  overdue: boolean
  /** Facebook no longer has the post: posting it again could be a duplicate, so Retry asks. */
  lost: boolean
}

/** Instagram states whose post can still be changed (its container, if any, is kept). */
const IG_OPEN_STATES: readonly PostState[] = ['NEW', 'READY', 'HELD', 'FAILED', 'SKIPPED', 'UPLOADED']

/**
 * Whether the caption and hashtags can still change: not on Facebook yet, or on Facebook with an
 * Instagram post still to come (the publisher refuses anything else).
 */
export function canCaption(v: Pick<VideoSummary, 'state' | 'instagram'>): boolean {
  return (
    !SUBMITTED_VIDEO_STATES.includes(v.state) ||
    (v.instagram !== null && IG_OPEN_STATES.includes(v.instagram.state))
  )
}

export interface AttemptView {
  at: string
  step: string
  outcome: string
  platform: string
  detail: string | null
}

export interface ActivityItem {
  id: number
  at: string
  actor: 'you' | 'scheduler' | 'import' | 'export'
  action: string
  videoId: number | null
  /** "Kismat · Ep 7" when the video is an episode of a series. */
  label?: string | null
  platform: string | null
  message: string
}

/** Publish's search box: videos and series (PLAN rev 21). */
export interface SearchResults {
  videos: Array<{
    id: number
    filename: string
    label: string | null
    caption: string | null
    state: VideoState
    instagramState: PostState | null
  }>
  series: Array<{ key: string; name: string; episodes: number }>
}

/** The Jobs screen's filters. */
export const JOB_FILTERS = ['all', 'running', 'failed', 'mine', 'background'] as const
export type JobFilter = (typeof JOB_FILTERS)[number]

export interface VideoDetail extends VideoSummary {
  /** The Reel length Meta documents for the API (REEL_MAX_DURATION_S); longer Reels get a warning. */
  reelMaxDurationS: number
  /** Its place in a series, with the episodes before and after it (for stepping through them). */
  episode: {
    label: string
    number: number | null
    index: number
    count: number
    prevId: number | null
    nextId: number | null
  } | null
  specIssues: Array<{ code: string; message: string; blocking: boolean }>
  media: {
    videoCodec: string | null
    audioCodec: string | null
    audioSampleRate: number | null
    fps: number | null
    bitrate: number | null
    container: string | null
    fileSize: number
  }
  attempts: AttemptView[]
  activity: ActivityItem[]
  metrics: MetricSnapshot[]
}

export interface MetricSnapshot {
  platform: SocialPlatform
  capturedAt: string
  metrics: Record<string, number>
}

export interface VideoPage {
  items: VideoSummary[]
  nextCursor: number | null
  total: number
  /** Every project in the library (the project filter's choices), whatever the filter. */
  projects: string[]
}

/** newest: added last first; time: due first ("post now" before any time, no time last); published: live last first. */
export const VIDEO_SORTS = ['newest', 'time', 'published'] as const
export type VideoSort = (typeof VIDEO_SORTS)[number]
/** Most videos one listVideos call returns; longer lists follow nextCursor. */
export const LIST_VIDEOS_MAX = 500

export const VideoFilterSchema = z.object({
  q: z.string().max(200).optional(),
  states: z.array(z.enum(VIDEO_STATES)).max(20).optional(),
  target: z.enum(PUBLISH_TARGETS).optional(),
  instagram: z.enum(['any', 'planned', 'published', 'none', 'failed']).optional(),
  project: z.string().max(500).optional(),
  run: z.string().max(200).optional(),
  hasCaption: z.boolean().optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  /** Just these videos (e.g. a selection). */
  ids: z.array(z.number().int().positive()).max(5000).optional(),
})
export type VideoFilter = z.infer<typeof VideoFilterSchema>

export type AttentionKind =
  | 'setup'
  | 'paused'
  | 'instagram-paused'
  | 'overdue'
  | 'facebook-pending'
  | 'facebook-overdue'
  | 'instagram-login'
  | 'instagram-storage'
  | 'held'
  | 'failed'
  | 'instagram-failed'
  | 'token'
  | 'scheduler'
  | 'missing-files'
  | 'newer-export'
  | 'stuck'
  | 'no-caption'
  | 'unplanned'
  // The computer's timezone isn't the one posts are timed in.
  | 'timezone'
  // Sent, and no longer on the platform: possibly deleted there, never sent again by itself.
  | 'facebook-lost'
  | 'instagram-lost'
  // Publish was sent to Instagram and it still isn't clear whether it was posted.
  | 'instagram-unsure'
  // Several planned posts share one caption (episode numbers forgotten).
  | 'same-caption'

export interface AttentionItem {
  kind: AttentionKind
  severity: 'info' | 'warn' | 'error'
  title: string
  detail: string
  count?: number
  videoIds?: number[]
  /** same-caption: the caption they share. */
  caption?: string
}

export interface Quota {
  used: number
  limit: number
  /** When the next slot frees up, if the limit is reached. */
  freesAt: string | null
}

export interface NextPost {
  videoId: number
  filename: string
  /** "Kismat Ki Aankh · Ep 7" when it is a numbered episode of a series. */
  label: string | null
  at: string
  platform: SocialPlatform
}

export interface SchedulerState {
  running: boolean
  paused: boolean
  autopilot: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  lastError: string | null
  /** Another program (reel-cli's worker) holds the worker lock. */
  blockedBy: string | null
}

export interface Overview {
  setUp: boolean
  account: { pageName: string | null; pageId: string | null; instagram: string | null }
  counts: Record<VideoState, number>
  total: number
  instagramCounts: Partial<Record<PostState, number>>
  quotas: { uploads: Quota; reels: Quota; instagram: Quota }
  paused: { facebook: string | null; instagram: string | null }
  next: NextPost[]
  attention: AttentionItem[]
  scheduler: SchedulerState
  pipeline: PipelineStage[]
}

export interface PipelineStage {
  key: 'library' | 'scheduled' | 'uploading' | 'processing' | 'live'
  facebook: number
  instagram: number
}

export interface JobProgress {
  done: number
  total: number
  current?: string
  phase?: string
}

export interface JobView {
  id: string
  kind: JobKind
  title: string
  status: JobStatus
  startedBy: 'you' | 'scheduler' | 'export' | 'import'
  progress: JobProgress | null
  result: unknown
  error: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface JobEventView {
  id: number
  at: string
  level: 'info' | 'warn' | 'error'
  message: string
  videoId: number | null
}

export interface JobDetail extends JobView {
  events: JobEventView[]
}

/** Kinds that only read, check or copy: they can be started again from the Jobs screen (never a publish). */
export const RERUNNABLE_JOBS = ['backup', 'insights-sync', 'reconcile', 'recheck', 'validate'] as const

export const JOB_KINDS = [
  'scan',
  'add-videos',
  'recheck',
  'validate',
  'publish',
  'reconcile',
  'instagram-cycle',
  'csv-import',
  'register-export',
  'reel-cli-import',
  'insights-sync',
  'backup',
] as const
export type JobKind = (typeof JOB_KINDS)[number]

export interface CalendarEntry {
  videoId: number
  filename: string
  /** "Kismat Ki Aankh · Ep 7" when it is a numbered episode of a series. */
  label: string | null
  platform: SocialPlatform
  at: string
  state: VideoState | PostState
  target: PublishTarget
  /** Still editable (not handed to Meta yet). */
  movable: boolean
  /** Its time passed and it isn't live (see VideoSummary.overdue). */
  overdue: boolean
}

export interface InstagramQueueItem {
  videoId: number
  filename: string
  state: PostState
  action: PublishAction | null
  dueAt: string | null
  /** It may be live already (see VideoSummary.lost). */
  lost: boolean
  /** What the scheduler will do next and why it's waiting. */
  next: 'prepare' | 'publish' | 'wait' | 'reconcile' | 'done' | 'failed' | 'skipped'
  reason: string | null
  /** When a waiting post's next step can happen (ISO); shown in the user's local time. */
  until?: string | null
}

export interface InstagramStatus {
  connected: boolean
  username: string | null
  igUserId: string | null
  paused: string | null
  counts: Partial<Record<PostState, number>>
  quota: Quota
  /** Still to post (and failed ones), next first. */
  queue: InstagramQueueItem[]
  overdue: InstagramQueueItem[]
  /** The latest live and skipped posts, newest first. */
  recent: InstagramQueueItem[]
}

export interface PublishPlanItem {
  videoId: number
  filename: string
  target: PublishTarget
  decision:
    | { kind: 'now' }
    | { kind: 'schedule'; at: string }
    | { kind: 'draft' }
    | { kind: 'hold'; reason: string; until: string | null }
    | { kind: 'skip'; reason: string }
    | { kind: 'invalid'; reasons: string[] }
}

export interface PublishPlan {
  pageLabel: string
  items: PublishPlanItem[]
  pendingReconcile: number
  /** Videos that would be sent (now, scheduled or draft). */
  submits: number
  /** Chosen videos the plan leaves out, and why (only when ids were given). */
  leftOut: Array<{ videoId: number; filename: string; reason: string }>
}

export interface SchedulePlanRow {
  videoId: number
  filename: string
  target: PublishTarget
  at: string
  /** Without one, Facebook refuses it and Instagram skips it. */
  hasCaption: boolean
  /** Short enough for Instagram. */
  instagramOk: boolean
}

export interface SchedulePlanView {
  rows: SchedulePlanRow[]
  /** Chosen videos left alone because they already have a time or Post now (Re-plan to move them). */
  alreadyPlanned: number
  unscheduled: Array<{ videoId: number; filename: string; reason: string }>
}

/** Where a click on a notification (or a tray item) takes you. */
export type NotifyTarget =
  | { videoId: number }
  | { screen: 'home' | 'calendar' | 'queue' | 'facebook' | 'instagram' | 'jobs' | 'analytics' }

/** Which notifications to show besides problems (failures, pauses, missed posts, logins). */
export interface NotificationPrefs {
  /** problems: only those; each: also every post as it goes live; digest: a summary once a day. */
  posts: 'problems' | 'each' | 'digest'
  /** The daily summary's time, HH:MM in the publishing timezone. */
  digestAt: string
}

export type BackupKind = 'nightly' | 'manual' | 'before-restore' | 'before-import' | 'other'

/** A copy of the publishing data in `<workspace>/publishing/backups/`. */
export interface BackupView {
  name: string
  at: string
  kind: BackupKind
  size: number
  /** What it holds; null when it can't be read (`error` says why). */
  videos: number | null
  planned: number | null
  posted: number | null
  error: string | null
}

/** What restoring a backup would do (apply: what it did). */
export interface RestoreView {
  /** The backup's file name, or the picked file's. */
  source: string
  at: string | null
  kind: BackupKind
  videos: number
  planned: number
  posted: number
  templates: number
  hashtagSets: number
  /** In the library now. */
  currentVideos: number
  /** Posts sent since the backup: kept as they are now (never posted twice). */
  sentSince: number
  /** Videos added since the backup, never sent: they leave the library (the files stay). */
  leaving: number
  applied: boolean
  /** After a restore: the copy of what was there before ("before restore"). */
  safety?: string
}

/** What importing a settings file would change (apply: what it changed). */
export interface SettingsImportView {
  exportedAt: string | null
  settings: Array<{ key: string; from: string | null; to: string }>
  /** Values that don't validate: left as they are. */
  problems: string[]
  templates: { added: string[]; replaced: string[]; same: number }
  hashtagSets: { added: string[]; replaced: string[]; same: number }
  series: number
  warnings: string[]
  applied: boolean
  /** The backup made first (Restore it to undo the import). */
  backup?: string
}

export interface CsvImportView {
  rows: number
  changed: number
  instagramChanged: number
  errors: Array<{ row: number; videoId: number | null; messages: string[] }>
  applied: boolean
}

export interface SettingsView {
  /** Current values of the editable settings (secrets excluded). */
  values: Record<string, string>
  defaults: Record<string, string>
  secrets: { FACEBOOK_APP_SECRET: boolean }
}

/** Settings → Publishing: the settings the app shows, in order (the Meta app secret is separate). */
export const PUBLISHING_SETTING_KEYS = [
  'FACEBOOK_APP_ID',
  'GRAPH_API_VERSION',
  'FACEBOOK_OAUTH_PORT',
  'TIMEZONE',
  'REEL_SLOTS',
  'VIDEO_SLOTS',
  'QUOTA_PER_24H',
  'DAILY_UPLOAD_LIMIT',
  'MIN_UPLOAD_GAP_SECONDS',
  'PUBLISH_CONCURRENCY',
  'MAX_RETRIES',
  'REEL_MAX_DURATION_S',
  'INSTAGRAM_DAILY_LIMIT',
  'INSTAGRAM_PREPARE_HOURS',
  'CATCHUP_GRACE_MINUTES',
  'WORKER_INTERVAL_SECONDS',
  'AUTOPILOT',
  'LOG_LEVEL',
] as const
export type PublishingSettingKey = (typeof PUBLISHING_SETTING_KEYS)[number]

export type LoginState =
  | { state: 'idle' }
  | { state: 'waiting'; url: string }
  | { state: 'choose-page'; pages: Array<{ id: string; name: string }> }
  | { state: 'done'; pageName: string; note?: string }
  | { state: 'failed'; error: string }

export interface AccountsView {
  facebook: {
    appConfigured: boolean
    connected: boolean
    /** Connected, but the login can't be read: the system keyring is locked or not ready. */
    keyringLocked: boolean
    pageId: string | null
    pageName: string | null
    tokenStore: 'keychain' | 'file' | 'memory'
    checkedAt: string | null
  }
  instagram: {
    connected: boolean
    username: string | null
    igUserId: string | null
    /** How it is connected: through the Facebook Page, or its own (direct) login. */
    via: 'page' | 'direct' | null
    /** Can post now (token valid; for direct, storage set up). */
    ready: boolean
    /** Direct login: when the token runs out (it is refreshed automatically before that). */
    tokenExpiresAt: string | null
    /** The longest Reel it takes now: 15 min with video storage set up, otherwise 90 s. */
    maxSeconds: number
  }
  login: LoginState
  instagramLogin: InstagramLoginState
  analyticsGranted: boolean
}

export type InstagramLoginState =
  | { state: 'idle' }
  | { state: 'waiting'; url: string }
  | { state: 'done'; username: string | null }
  | { state: 'failed'; error: string }

export type StorageProvider = 's3' | 'azure'

/**
 * The person's video storage (secrets never returned): Instagram fetches Reels from it by link. Needed for
 * every Reel with the direct login, and for Reels over 90 s with the Page-linked one.
 */
export interface InstagramStorageView {
  provider: StorageProvider
  // S3-compatible (S3, R2, B2, …)
  endpoint: string
  region: string
  bucket: string
  prefix: string
  publicBaseUrl: string
  accessKeyId: string
  virtualHosted: boolean
  secretSet: boolean
  // Azure Blob Storage
  azureContainer: string
  /** The storage account the saved connection string points at (not secret). */
  azureAccount: string | null
  azureConnectionSet: boolean
  ready: boolean
}

/** Instagram direct login and the video storage (secrets never returned). */
export interface InstagramDirectView {
  appId: string
  appSecretSet: boolean
  /** Register this in the Instagram app's valid OAuth redirect URIs. */
  redirectUri: string
  tokenExpiresAt: string | null
  storage: InstagramStorageView
}

export interface VerifyView {
  ok: boolean
  type: string | null
  expires: string | null
  scopes: string[]
  problems: string[]
}

export interface HealthCheckView {
  name: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
}

export interface AnalyticsView {
  days: number
  /** Posts published in the range. */
  posted: { facebook: number; instagram: number }
  /** Latest numbers of the posts in the range (null: none known); `withNumbers` posts have views. */
  totals: { views: number | null; reach: number | null; interactions: number | null; withNumbers: number }
  byDay: Array<{ day: string; facebook: number; instagram: number }>
  /** [weekday 0=Mon][hour 0-23]: average views (heatmapKind 'views') or posts ('posts'). */
  heatmap: number[][]
  /** Posts behind each heatmap cell. */
  heatmapPosts: number[][]
  heatmapKind: 'views' | 'posts'
  /** Average views per hour (hours with 2+ posts) and suggested posting times once there is enough. */
  bestTimes: {
    hours: Array<{ hour: number; posts: number; avgViews: number }>
    suggestion: string[] | null
    needed: number
  }
  formats: Array<{ label: string; posts: number; avgViews: number | null }>
  failures: Array<{ reason: string; count: number }>
  uploadsPerDay: Array<{ day: string; uploads: number; limit: number }>
  avgMinutesToLive: number | null
  topPosts: Array<{
    videoId: number
    filename: string
    label: string | null
    platform: SocialPlatform
    views: number
    reach: number | null
    interactions: number | null
    permalink: string | null
  }>
  series: Array<{
    key: string
    name: string
    episodes: number
    facebook: number
    instagram: number
    views: number | null
    avgViews: number | null
  }>
  /** not-granted: analytics access not given; never-synced; no-data: synced, no numbers for this range. */
  insights: 'not-granted' | 'never-synced' | 'no-data' | 'ok'
  /** Platforms whose numbers Meta refused at the last sync for want of permission. */
  accessMissing: Array<'facebook' | 'instagram'>
  /** False with a direct Instagram login (it has no insights permission). */
  instagramInsights: boolean
  insightsAvailable: boolean
  lastInsightsSync: string | null
}

export interface ReelCliImportPreview {
  path: string
  ok: boolean
  problem: string | null
  videos: number
  published: number
  instagramPosts: number
  pageName: string | null
  hasToken: boolean
  workerRunning: boolean
  settings: string[]
}

export interface CaptionTemplate {
  id: number
  name: string
  caption: string
  hashtags: string[]
}

export interface HashtagSet {
  id: number
  name: string
  hashtags: string[]
}

/** What "After export" in the export drawer asks the publisher to do with a run's parts. */
export const AfterExportSchema = z.object({
  enabled: z.boolean(),
  captionTemplate: z.string().max(2200),
  hashtags: z.array(z.string().max(100)).max(30),
  facebook: z.boolean(),
  instagram: z.boolean(),
  schedule: z.enum(['next-slots', 'from-date', 'draft']),
  fromDate: z.string().max(40).nullable(),
})
export type AfterExport = z.infer<typeof AfterExportSchema>

export const DEFAULT_AFTER_EXPORT: AfterExport = {
  enabled: false,
  captionTemplate: 'Part {part}/{total} — {name}',
  hashtags: [],
  facebook: true,
  instagram: true,
  schedule: 'next-slots',
  fromDate: null,
}

// ---------------------------------------------------------------------------------------------- calls

const id = z.number().int().positive()
const ids = z.array(id).max(5000)
const iso = z.string().max(40)
const path = z.string().min(1).max(4096)

const VideoPatch = z.object({
  caption: z.string().max(2200).nullable().optional(),
  hashtags: z.array(z.string().max(100)).max(30).optional(),
  title: z.string().max(255).nullable().optional(),
  action: z.enum(ACTIONS).nullable().optional(),
  scheduledAt: iso.nullable().optional(),
  publishTarget: z.enum(PUBLISH_TARGETS).optional(),
  isAiGenerated: z.boolean().optional(),
  /** The Instagram cover frame (ms); null lets Instagram choose. Past the end: the last frame. */
  coverOffsetMs: z
    .number()
    .int()
    .min(0)
    .max(24 * 3_600_000)
    .nullable()
    .optional(),
  instagram: z
    .object({ action: z.enum(ACTIONS).nullable().optional(), scheduledAt: iso.nullable().optional() })
    .optional(),
})
export type VideoPatch = z.infer<typeof VideoPatch>

const ScheduleOptions = z.object({
  ids: ids.optional(),
  days: z.number().int().min(1).max(365).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  order: z.enum(SCHEDULE_ORDERS).optional(),
  reset: z.boolean().optional(),
  from: iso.optional(),
})

// ------------------------------------------------------------------------------------------- series

/** Where a series' episodes stand on one platform. */
export interface SeriesPlatformCounts {
  published: number
  /** Sent to the platform and waiting there, or planned in Reel Studio with a time (or post now). */
  scheduled: number
  /** Their time passed and they aren't live (not counted in `scheduled`). */
  missed: number
  /** No time yet. */
  unplanned: number
  failed: number
  skipped: number
}

export type SeriesIssueKind =
  'missed' | 'gap' | 'order' | 'failed' | 'no-caption' | 'same-caption' | 'no-number'

export interface SeriesIssue {
  kind: SeriesIssueKind
  text: string
  videoIds: number[]
}

/** The parts of one story (shared/series.ts groups them). */
export interface SeriesSummary {
  key: string
  name: string
  episodes: number
  /** Episodes with a number (from the export or the file name). */
  numbered: number
  facebook: SeriesPlatformCounts
  instagram: SeriesPlatformCounts | null
  next: { videoId: number; episode: number | null; at: string; platform: 'facebook' | 'instagram' } | null
  /** The latest time any episode has, on either platform. */
  lastAt: string | null
  issues: SeriesIssue[]
  /** The series caption ({n} {part} {total}) and hashtags, when saved. */
  caption: string | null
  hashtags: string[]
}

export interface SeriesEpisode {
  episode: number | null
  video: VideoSummary
}

export interface SeriesDetail {
  series: SeriesSummary
  episodes: SeriesEpisode[]
}

export interface SeriesSchedulePlan {
  rows: Array<{
    videoId: number
    episode: number | null
    filename: string
    facebookAt: string | null
    instagramAt: string | null
  }>
  skipped: Array<{ videoId: number; filename: string; reason: string }>
  /** Facebook times further ahead than it schedules natively: sent when they come within range. */
  beyondWindow: number
  applied: boolean
}

export interface ShiftPlan {
  rows: Array<{
    videoId: number
    filename: string
    facebook: { from: string; to: string } | null
    instagram: { from: string; to: string } | null
  }>
  skipped: Array<{ videoId: number; filename: string; reason: string }>
  applied: boolean
}

const seriesKey = z.string().min(3).max(600)

/** Every call the window may make, with its parameters. */
export const PUBLISHING_CALLS = {
  overview: z.object({}),
  health: z.object({}),
  listVideos: z.object({
    filter: VideoFilterSchema.optional(),
    cursor: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(LIST_VIDEOS_MAX).optional(),
    sort: z.enum(VIDEO_SORTS).optional(),
  }),
  getVideo: z.object({ id }),
  updateVideo: z.object({ id, version: z.number().int().min(1), patch: VideoPatch }),
  bulkUpdate: z.object({ ids, patch: VideoPatch }),
  addVideos: z.object({ paths: z.array(path).min(1).max(500), copy: z.boolean() }),
  scanFolder: z.object({ dir: path }),
  recheck: z.object({ ids: ids.optional() }),
  validate: z.object({ ids: ids.optional() }),
  schedulePreview: ScheduleOptions,
  scheduleApply: ScheduleOptions,
  scheduleClear: z.object({ ids }),
  exportCsv: z.object({ all: z.boolean() }),
  importCsv: z.object({
    text: z.string().max(20_000_000),
    dryRun: z.boolean(),
    partial: z.boolean().optional(),
    force: z.boolean().optional(),
  }),
  publishPreview: z.object({
    ids: ids.optional(),
    draft: z.boolean().optional(),
    /** Plan the chosen videos as "post now"; nothing is changed until `publish` confirms it. */
    postNow: z.boolean().optional(),
  }),
  publish: z.object({
    ids: ids.optional(),
    draft: z.boolean().optional(),
    /** Set the chosen videos to "post now" and send them, in one step. */
    postNow: z.boolean().optional(),
    concurrency: z.number().int().min(1).max(5).optional(),
    idempotencyKey: z.string().min(8).max(100),
  }),
  reconcile: z.object({}),
  retry: z.object({
    ids: ids.optional(),
    drafts: z.boolean().optional(),
    /** Also posts that may be live already: only after asking, they could be posted twice. */
    confirmLost: z.boolean().optional(),
  }),
  resumePublishing: z.object({}),
  calendar: z.object({ from: iso, to: iso }),
  instagramStatus: z.object({}),
  instagramPlan: z.object({
    offsetMinutes: z.number().int().min(-1440).max(1440),
    ids: ids.optional(),
    apply: z.boolean(),
  }),
  instagramSchedule: z.object({
    ids: ids.optional(),
    from: iso.optional(),
    /** Plan again posts that already have a time (not yet on Instagram). */
    reset: z.boolean().optional(),
    apply: z.boolean(),
  }),
  listSeries: z.object({}),
  seriesDetail: z.object({ key: seriesKey }),
  saveSeries: z.object({
    key: seriesKey,
    name: z.string().max(200).nullable().optional(),
    caption: z.string().max(2200).nullable().optional(),
    hashtags: z.array(z.string().max(100)).max(30).optional(),
  }),
  /** Times for a series: from a date, at these times of day, every N days, in episode order. */
  seriesSchedule: z.object({
    key: seriesKey,
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    times: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/))
      .min(1)
      .max(8),
    everyDays: z.number().int().min(1).max(14),
    /** 'after-last': episodes without a time, after the series' latest time. 'replan': every episode not yet sent. */
    mode: z.enum(['after-last', 'replan']),
    fromEpisode: z.number().int().min(0).max(100_000).optional(),
    facebook: z.boolean(),
    instagram: z.boolean(),
    instagramOffsetMinutes: z.number().int().min(-720).max(720),
    apply: z.boolean(),
  }),
  /** Moves the times of posts not yet sent by the same amount (order kept). */
  shiftTimes: z.object({
    ids,
    minutes: z.number().int().min(-43_200).max(43_200),
    facebook: z.boolean(),
    instagram: z.boolean(),
    apply: z.boolean(),
  }),
  instagramRunCycle: z.object({ ids: ids.optional() }),
  instagramRetry: z.object({ ids: ids.optional(), confirmLost: z.boolean().optional() }),
  instagramResume: z.object({}),
  catchUp: z.object({
    /** push-back: the missed posts and everything after them move by whole days (order kept). */
    action: z.enum(['reschedule', 'post-spaced', 'skip', 'push-back']),
    ids,
    apply: z.boolean(),
    /** Which platform's missed posts (default Instagram). */
    platform: z.enum(['facebook', 'instagram']).optional(),
  }),
  listJobs: z.object({
    limit: z.number().int().min(1).max(500).optional(),
    filter: z.enum(JOB_FILTERS).optional(),
    /** Older than this job's creation time (paging). */
    before: z.string().max(40).optional(),
  }),
  /** Starts a finished job of a kind that only reads, checks or copies (`RERUNNABLE`) again. */
  rerunJob: z.object({ id: z.string().min(1).max(100) }),
  search: z.object({ q: z.string().max(200) }),
  getJob: z.object({ id: z.string().min(1).max(100) }),
  cancelJob: z.object({ id: z.string().min(1).max(100) }),
  activity: z.object({
    before: z.number().int().optional(),
    videoId: id.optional(),
    /** Words that must all be in the message (or the episode name). */
    q: z.string().max(200).optional(),
    actor: z.enum(['you', 'scheduler', 'import', 'export']).optional(),
    platform: z.enum(['facebook', 'instagram']).optional(),
    /** Only failures and pauses. */
    problems: z.boolean().optional(),
    /** ISO day bounds (inclusive), in the publishing timezone's days as the window sends them. */
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
  }),
  settings: z.object({}),
  updateSettings: z.object({
    values: z.record(z.string().max(64), z.string().max(2000)),
    appSecret: z.string().max(500).optional(),
  }),
  accounts: z.object({}),
  connectFacebook: z.object({
    withInstagram: z.boolean(),
    withAnalytics: z.boolean(),
    /** Pick a Page again even when Instagram or analytics are being added. */
    switchPage: z.boolean().optional(),
  }),
  choosePage: z.object({ pageId: z.string().regex(/^\d+$/) }),
  cancelLogin: z.object({}),
  verifyFacebook: z.object({}),
  disconnectFacebook: z.object({}),
  connectInstagram: z.object({}),
  /** Connect the Page reel-cli is already connected to (its token, read from reel-cli's keychain). */
  useReelCliPage: z.object({ path }),
  instagramDirect: z.object({}),
  saveInstagramDirect: z.object({
    appId: z.string().max(40).optional(),
    appSecret: z.string().max(200).optional(),
    storage: z
      .object({
        endpoint: z.string().max(300).optional(),
        region: z.string().max(60).optional(),
        bucket: z.string().max(200).optional(),
        prefix: z.string().max(200).optional(),
        publicBaseUrl: z.string().max(300).optional(),
        accessKeyId: z.string().max(200).optional(),
        virtualHosted: z.boolean().optional(),
        secretAccessKey: z.string().max(300).optional(),
        provider: z.enum(['s3', 'azure']).optional(),
        azureConnectionString: z.string().max(1000).optional(),
        azureContainer: z.string().max(63).optional(),
      })
      .optional(),
  }),
  testStorage: z.object({}),
  /** Reel Studio's files in the storage now; `clean` first removes leftovers over an hour old. */
  storageUsage: z.object({ clean: z.boolean() }),
  connectInstagramDirect: z.object({}),
  cancelInstagramLogin: z.object({}),
  connectInstagramToken: z.object({ token: z.string().min(1).max(2000) }),
  disconnectInstagram: z.object({}),
  scheduler: z.object({}),
  setScheduler: z.object({ paused: z.boolean().optional(), autopilot: z.boolean().optional() }),
  analytics: z.object({ days: z.number().int().min(1).max(365) }),
  analyticsCsv: z.object({ days: z.number().int().min(1).max(365) }),
  syncInsights: z.object({}),
  captionTemplates: z.object({}),
  saveCaptionTemplate: z.object({
    id: id.optional(),
    name: z.string().min(1).max(100),
    caption: z.string().max(2200),
    hashtags: z.array(z.string().max(100)).max(30),
  }),
  deleteCaptionTemplate: z.object({ id }),
  hashtagSets: z.object({}),
  saveHashtagSet: z.object({
    id: id.optional(),
    name: z.string().min(1).max(100),
    hashtags: z.array(z.string().max(100)).max(30),
  }),
  deleteHashtagSet: z.object({ id }),
  reelCliImportPreview: z.object({ path }),
  importFromReelCli: z.object({ path, copyVideos: z.boolean() }),
  projectPublishing: z.object({ project: z.string().max(500) }),
  eventsSince: z.object({ afterId: z.number().int().min(0) }),
  backupNow: z.object({}),
  listBackups: z.object({}),
  /** A backup by name (in the backups folder) or a file picked in the dialog (main checks it). */
  restoreBackup: z
    .object({
      name: z
        .string()
        .regex(/^[\w.-]+\.db$/)
        .max(200)
        .optional(),
      path: z.string().min(1).max(4096).optional(),
      apply: z.boolean(),
    })
    .refine((p) => Boolean(p.name) !== Boolean(p.path), 'Choose one backup'),
  exportSettings: z.object({}),
  notifications: z.object({}),
  setNotifications: z.object({
    posts: z.enum(['problems', 'each', 'digest']),
    digestAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  }),
  importSettings: z.object({ content: z.string().max(5_000_000), apply: z.boolean() }),
} as const
export type PublishingMethod = keyof typeof PUBLISHING_CALLS
export type PublishingParams<M extends PublishingMethod> = z.infer<(typeof PUBLISHING_CALLS)[M]>

export interface ProjectPublishing {
  project: string
  parts: number
  queued: number
  facebook: { scheduled: number; published: number }
  instagram: { scheduled: number; published: number }
  byPart: Array<{
    run: string
    part: number
    videoId: number
    facebook: VideoState
    instagram: PostState | null
  }>
}

/** What each call returns. */
export interface PublishingResults {
  overview: Overview
  health: HealthCheckView[]
  listVideos: VideoPage
  getVideo: VideoDetail | null
  updateVideo: VideoSummary
  bulkUpdate: { updated: number; skipped: Array<{ id: number; reason: string }> }
  addVideos: { jobId: string }
  scanFolder: { jobId: string }
  recheck: { jobId: string }
  validate: { jobId: string }
  schedulePreview: SchedulePlanView
  scheduleApply: SchedulePlanView
  scheduleClear: { cleared: number }
  exportCsv: { csv: string; rows: number }
  importCsv: CsvImportView
  publishPreview: PublishPlan
  publish: { jobId: string }
  reconcile: { jobId: string }
  /** `lost`: left alone because they may be live already (retry those one by one). */
  retry: { reset: number; lost: number }
  resumePublishing: { resumed: boolean }
  calendar: CalendarEntry[]
  instagramStatus: InstagramStatus
  instagramPlan: { planned: number; skipped: Array<{ videoId: number; reason: string }>; applied: boolean }
  listSeries: SeriesSummary[]
  seriesDetail: SeriesDetail
  saveSeries: SeriesSummary
  seriesSchedule: SeriesSchedulePlan
  shiftTimes: ShiftPlan
  instagramSchedule: {
    rows: Array<{ videoId: number; filename: string; at: string }>
    skipped: Array<{ videoId: number; filename: string; reason: string }>
    applied: boolean
  }
  instagramRunCycle: { jobId: string }
  instagramRetry: { reset: number; lost: number }
  instagramResume: { resumed: boolean }
  catchUp: {
    /** `at` null: skipped, or no free slot found (left as it is). */
    changes: Array<{ videoId: number; at: string | null; from?: string; label?: string }>
    applied: boolean
    /** Push back: by how many days, how many later posts move too, and Facebook posts that keep their time. */
    pushBack?: { days: number; later: number; kept: number }
  }
  listJobs: JobView[]
  rerunJob: { jobId: string }
  search: SearchResults
  getJob: JobDetail | null
  cancelJob: { cancelled: boolean }
  activity: ActivityItem[]
  settings: SettingsView
  updateSettings: { ok: boolean; problems: string[] }
  accounts: AccountsView
  connectFacebook: LoginState
  choosePage: LoginState
  cancelLogin: LoginState
  verifyFacebook: VerifyView
  disconnectFacebook: AccountsView
  connectInstagram: AccountsView
  useReelCliPage: AccountsView
  instagramDirect: InstagramDirectView
  saveInstagramDirect: { ok: boolean; problems: string[]; view: InstagramDirectView }
  testStorage: { ok: boolean; url: string | null; error: string | null }
  storageUsage: { count: number; bytes: number; removed: number; error: string | null }
  connectInstagramDirect: InstagramLoginState
  cancelInstagramLogin: InstagramLoginState
  connectInstagramToken: AccountsView
  disconnectInstagram: AccountsView
  scheduler: SchedulerState
  setScheduler: SchedulerState
  analytics: AnalyticsView
  analyticsCsv: { csv: string; rows: number }
  syncInsights: { jobId: string }
  captionTemplates: CaptionTemplate[]
  saveCaptionTemplate: CaptionTemplate
  deleteCaptionTemplate: { deleted: boolean }
  hashtagSets: HashtagSet[]
  saveHashtagSet: HashtagSet
  deleteHashtagSet: { deleted: boolean }
  reelCliImportPreview: ReelCliImportPreview
  importFromReelCli: { jobId: string }
  projectPublishing: ProjectPublishing
  eventsSince: PublishingEvent[]
  backupNow: { jobId: string }
  listBackups: BackupView[]
  restoreBackup: RestoreView
  exportSettings: { json: string; settings: number; templates: number; hashtagSets: number }
  notifications: NotificationPrefs
  setNotifications: NotificationPrefs
  importSettings: SettingsImportView
}

/** The window calls one method with its parameters; main validates and forwards. */
export const PublishingCallSchema = z.object({
  method: z.string().max(64),
  params: z.unknown().optional(),
})

export function parseCall(raw: unknown): { method: PublishingMethod; params: unknown } {
  const { method, params } = PublishingCallSchema.parse(raw)
  if (!(method in PUBLISHING_CALLS)) throw new Error(`Unknown publishing call: ${method}`)
  const m = method as PublishingMethod
  return { method: m, params: PUBLISHING_CALLS[m].parse(params ?? {}) }
}

/** A call's outcome as it crosses process boundaries: errors stay readable, never stack traces. */
export type CallResult<T> = { ok: true; value: T } | { ok: false; error: string; code?: string }

// ---------------------------------------------------------------------------------------------- events

export type PublishingEvent = { id: number; at: string } & (
  | { type: 'job'; job: JobView }
  | { type: 'job-event'; jobId: string; event: JobEventView }
  | { type: 'videos'; ids: number[] }
  | { type: 'overview' }
  | { type: 'login'; login: LoginState }
  | { type: 'instagram-login'; login: InstagramLoginState }
  | { type: 'scheduler'; scheduler: SchedulerState }
  | { type: 'settings' }
  | { type: 'notify'; title: string; body: string; level: 'info' | 'warn' | 'error'; target?: NotifyTarget }
)
export type PublishingEventBody = PublishingEvent extends infer E
  ? E extends PublishingEvent
    ? Omit<E, 'id' | 'at'>
    : never
  : never

/** Settings main keeps (the window and the tray), not the publisher. */
export interface PublishingAppSettings {
  /** Keep publishing in the tray when the window closes. */
  background: boolean
  /** Start in the tray when you log in (~/.config/autostart). */
  startAtLogin: boolean
  /** REEL_MOCK_META=1: a stand-in for Facebook and Instagram; nothing leaves the machine. */
  mockMeta: boolean
}

export const PublishingAppSettingsSchema = z.object({
  background: z.boolean().optional(),
  startAtLogin: z.boolean().optional(),
})

/** What the window can do for publishing (implemented by the preload; mocked in tests). */
export interface PublishingPlatform {
  call<M extends PublishingMethod>(method: M, params: PublishingParams<M>): Promise<PublishingResults[M]>
  onEvent(cb: (e: PublishingEvent) => void): () => void
  appSettings(): Promise<PublishingAppSettings>
  setAppSettings(
    patch: Partial<Pick<PublishingAppSettings, 'background' | 'startAtLogin'>>,
  ): Promise<PublishingAppSettings>
  /** File dialog for videos to add to the library (multiple). */
  pickVideos(): Promise<string[]>
  /** Folder dialog (scan a folder, or the reel-cli folder to import). */
  pickFolder(title: string): Promise<string | null>
  /** Sends a finished export run's done parts to publishing with these "After export" settings. */
  registerRun(runDir: string, afterExport: AfterExport): Promise<{ registered: number }>
  /** Save dialog, then writes the CSV (`name`: the suggested file name). Null if cancelled. */
  saveCsv(csv: string, name?: string): Promise<string | null>
  /** Open dialog, then reads the CSV. Null if cancelled. */
  openCsv(): Promise<string | null>
  /** Opens a Facebook or Instagram link in the browser. */
  openExternal(url: string): Promise<void>
  /** Open dialog for a backup to restore; the path is then allowed for `restoreBackup`. */
  pickBackupFile(): Promise<string | null>
  /** Shows the backups folder in the file manager. */
  openBackupsFolder(): Promise<void>
  /** Save dialog, then writes the settings file. Null if cancelled. */
  saveSettingsFile(json: string): Promise<string | null>
  /** Open dialog, then reads a settings file. Null if cancelled. */
  openSettingsFile(): Promise<string | null>
  /** A notification or tray item was clicked: go there (also one clicked before the window was ready). */
  onOpen(cb: (target: NotifyTarget) => void): () => void
}

// ---------------------------------------------------------------------------------------------- main ↔ publisher

/** Requests that only main may send (not reachable from the window). */
export interface MainRequests {
  /** A part of an export run finished: register it, and apply "After export". */
  registerExportPart: {
    projectDir: string
    projectRel: string
    runDir: string
    runId: string
    projectName: string
    part: { index: number; total: number; label: string; fileName: string; durationSec: number }
    afterExport: AfterExport | null
  }
  /** The workspace moved: reopen the publishing data at its new place. */
  setWorkspace: { root: string }
  /** The ffmpeg and ffprobe to use from now on (chosen in the app, or just installed). */
  setMediaTools: { ffmpeg: string; ffprobe: string }
  /** The app is quitting: stop at a safe point. */
  shutdown: Record<string, never>
}

/** Messages the publisher sends main besides events and call results. */
export type PublisherToMain =
  | { kind: 'result'; requestId: number; result: CallResult<unknown> }
  | { kind: 'event'; event: PublishingEvent }
  | { kind: 'open-url'; url: string }
  /** A history.json entry; `project` is the project folder relative to the workspace root. */
  | { kind: 'history'; project: string; type: string; message: string; run?: string }
  | { kind: 'ready' }
  /** The publishing data can't be opened (kept trying), or null: it is open again. */
  | { kind: 'data-problem'; error: string | null }
  | { kind: 'log'; level: 'info' | 'warn' | 'error'; message: string }

export type MainToPublisher =
  | { kind: 'call'; requestId: number; method: string; params: unknown }
  | { kind: 'main'; requestId: number; method: keyof MainRequests; params: unknown }
