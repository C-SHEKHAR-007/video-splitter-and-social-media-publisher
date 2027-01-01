import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import {
  DEFAULT_AFTER_EXPORT,
  INSTAGRAM_MAX_SECONDS,
  LIST_VIDEOS_MAX,
  type AfterExport,
  type JobView,
  type InstagramLoginState,
  type LoginState,
  type NotifyTarget,
  type Overview,
  type PublishingAppSettings,
  type PublishingEvent,
  type PublishingMethod,
  type PublishingParams,
  type PublishingResults,
  type SchedulerState,
  type VideoFilter,
  type VideoPage,
  type VideoSort,
} from '@shared/publishing'
import { platform } from '@/platform'
import { askConfirm, useConfirmStore } from '@/store/confirmStore'
import { useUiStore } from '@/store/uiStore'

export type Mode = 'home' | 'studio' | 'publish'
export type PublishScreen =
  | 'home'
  | 'facebook'
  | 'series'
  | 'queue'
  | 'library'
  | 'calendar'
  | 'instagram'
  | 'jobs'
  | 'activity'
  | 'analytics'
  | 'accounts'
  | 'settings'

const AFTER_EXPORT_KEY = 'reel.afterExport'

function loadAfterExport(): AfterExport {
  try {
    const raw = localStorage.getItem(AFTER_EXPORT_KEY)
    // Sending to publishing is always off until ticked for this session's exports.
    return raw
      ? { ...DEFAULT_AFTER_EXPORT, ...(JSON.parse(raw) as Partial<AfterExport>), enabled: false }
      : DEFAULT_AFTER_EXPORT
  } catch {
    return DEFAULT_AFTER_EXPORT
  }
}

interface PublishState {
  mode: Mode
  screen: PublishScreen
  /** The video open in the Video panel (any screen). */
  videoId: number | null
  /** The job open in the job panel. */
  jobId: string | null
  /** The series open on the Series screen (null: the list). */
  seriesKey: string | null
  openSeries: (key: string | null) => void
  overview: Overview | null
  scheduler: SchedulerState | null
  login: LoginState
  instagramLogin: InstagramLoginState
  /** Publishing jobs, newest first (live). */
  jobs: JobView[]
  app: PublishingAppSettings | null
  /** The longest Reel Instagram takes now: 90 s, or 15 min with video storage set up. */
  instagramMaxSeconds: number
  /** Bumps when videos change, so open screens refetch. */
  videosVersion: number
  settingsVersion: number
  lastEventId: number
  connected: boolean
  error: string | null
  afterExport: AfterExport
  setMode: (mode: Mode) => void
  go: (screen: PublishScreen) => void
  /** Just these videos in the Queue (from Home's "Show"), selected, until cleared. */
  focus: { ids: number[]; label: string } | null
  showVideos: (ids: number[], label: string) => void
  clearFocus: () => void
  openVideo: (id: number | null) => void
  /** The open video has edits not saved yet: closing it or opening another one asks first. */
  videoDirty: boolean
  setVideoDirty: (dirty: boolean) => void
  openJob: (id: string | null) => void
  setAfterExport: (patch: Partial<AfterExport>) => void
}

const MODE_KEY = 'reel.mode'

/** The tab this window was on (a reload comes back to it); a new window opens on Home. */
function sessionMode(): Mode {
  try {
    const m = sessionStorage.getItem(MODE_KEY)
    return m === 'studio' || m === 'publish' ? m : 'home'
  } catch {
    return 'home'
  }
}

function rememberMode(mode: Mode): Mode {
  try {
    sessionStorage.setItem(MODE_KEY, mode)
  } catch {
    // Not stored: a reload opens on Home.
  }
  return mode
}

export const usePublishStore = create<PublishState>()((set, get) => ({
  mode: sessionMode(),
  screen: 'home',
  videoId: null,
  jobId: null,
  overview: null,
  scheduler: null,
  login: { state: 'idle' },
  instagramLogin: { state: 'idle' },
  jobs: [],
  app: null,
  instagramMaxSeconds: INSTAGRAM_MAX_SECONDS,
  videosVersion: 0,
  settingsVersion: 0,
  lastEventId: 0,
  connected: false,
  error: null,
  afterExport: loadAfterExport(),
  setMode: (mode) => set({ mode: rememberMode(mode) }),
  // Going to Series from the menu shows the list (openSeries opens one).
  go: (screen) =>
    set({
      mode: rememberMode('publish'),
      screen,
      focus: null,
      ...(screen === 'series' ? { seriesKey: null } : {}),
    }),
  focus: null,
  showVideos: (ids, label) => set({ mode: rememberMode('publish'), screen: 'queue', focus: { ids, label } }),
  clearFocus: () => set({ focus: null }),
  openVideo: (videoId) => {
    const s = get()
    if (!s.videoDirty || videoId === s.videoId) return set({ videoId })
    // Already asking (Escape pressed twice, say): one question at a time.
    if (useConfirmStore.getState().request) return
    void askConfirm({
      title: 'Discard your changes?',
      message: 'This video has edits that aren’t saved yet.',
      confirmLabel: 'Discard',
      tone: 'danger',
    }).then((ok) => {
      if (ok) set({ videoId, videoDirty: false })
    })
  },
  videoDirty: false,
  setVideoDirty: (videoDirty) => set({ videoDirty }),
  openJob: (jobId) => set({ jobId }),
  seriesKey: null,
  openSeries: (seriesKey) =>
    set(
      seriesKey ? { mode: rememberMode('publish'), screen: 'series', seriesKey, focus: null } : { seriesKey },
    ),
  setAfterExport: (patch) =>
    set((s) => {
      const afterExport = { ...s.afterExport, ...patch }
      try {
        localStorage.setItem(AFTER_EXPORT_KEY, JSON.stringify(afterExport))
      } catch {
        /* per-session only */
      }
      return { afterExport }
    }),
}))

/** One call to the publisher; errors become rejected promises with readable messages. */
export function pub<M extends PublishingMethod>(
  method: M,
  params: PublishingParams<M>,
): Promise<PublishingResults[M]> {
  return platform.publishing.call(method, params)
}

export function errorText(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

const LATE: ReadonlySet<string> = new Set(['overdue', 'facebook-overdue'])
/** The posts Home says are late: when they change, the lists and the calendar must mark them too. */
export function lateKey(o: Overview | null): string | null {
  if (!o) return null
  return o.attention
    .filter((a) => LATE.has(a.kind))
    .map((a) => `${a.kind}:${a.count ?? 0}:${a.videoIds?.join(',') ?? ''}`)
    .join('|')
}

/** Background passes come as often as every 5 s; the overview follows them at most this often. */
const PASS_REFRESH_MS = 30_000
let passRefreshAt = 0

let overviewTimer: ReturnType<typeof setTimeout> | null = null
function refreshOverview(): void {
  if (overviewTimer) return
  overviewTimer = setTimeout(() => {
    overviewTimer = null
    pub('overview', {})
      .then((overview) =>
        usePublishStore.setState((s) => {
          // Time passing makes posts late without any video event: open lists reload only then.
          const before = lateKey(s.overview)
          const late = before !== null && before !== lateKey(overview)
          return {
            overview,
            scheduler: overview.scheduler,
            connected: true,
            error: null,
            ...(late ? { videosVersion: s.videosVersion + 1 } : {}),
          }
        }),
      )
      .catch((err: unknown) => usePublishStore.setState({ error: errorText(err) }))
  }, 150)
}

function apply(e: PublishingEvent): void {
  const s = usePublishStore.getState()
  if (e.id <= s.lastEventId) return
  const patch: Partial<PublishState> = { lastEventId: e.id }
  switch (e.type) {
    case 'job': {
      const rest = s.jobs.filter((j) => j.id !== e.job.id)
      patch.jobs = [e.job, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100)
      if (e.job.status !== 'running' && e.job.status !== 'queued') refreshOverview()
      break
    }
    case 'videos':
      patch.videosVersion = s.videosVersion + 1
      break
    case 'overview':
      refreshOverview()
      break
    case 'login':
      patch.login = e.login
      if (e.login.state === 'done') refreshOverview()
      break
    case 'instagram-login':
      patch.instagramLogin = e.login
      if (e.login.state === 'done') refreshOverview()
      break
    case 'scheduler':
      patch.scheduler = e.scheduler
      // After a background pass: a post may have missed its time since, which no other event tells.
      if (e.scheduler.lastRunAt !== s.scheduler?.lastRunAt && Date.now() - passRefreshAt >= PASS_REFRESH_MS) {
        passRefreshAt = Date.now()
        refreshOverview()
      }
      break
    case 'settings':
      patch.settingsVersion = s.settingsVersion + 1
      refreshOverview()
      // Video storage decides how long an Instagram Reel can be.
      void pub('accounts', {})
        .then((a) => usePublishStore.setState({ instagramMaxSeconds: a.instagram.maxSeconds }))
        .catch(() => undefined)
      break
    case 'notify':
      // "3 posts missed their time: open Home": Home must show them by then.
      if (e.level !== 'info') refreshOverview()
      // OS notifications only show when the window is in the background; in the app it's a toast.
      useUiStore
        .getState()
        .notify(
          `${e.title}: ${e.body}`,
          e.level === 'info' ? 'info' : 'warn',
          e.target ? { label: 'Show', run: () => openTarget(e.target!) } : undefined,
        )
      break
    default:
      break
  }
  usePublishStore.setState(patch)
}

/**
 * Runs a publisher call started from a button: errors become a toast instead of an unhandled rejection;
 * `done` (optional) is the toast on success. Resolves with the value, or null on failure.
 */
export async function act<T>(call: Promise<T>, done?: string | ((value: T) => string)): Promise<T | null> {
  try {
    const value = await call
    if (done) useUiStore.getState().notify(typeof done === 'function' ? done(value) : done)
    return value
  } catch (err) {
    useUiStore.getState().notify(errorText(err), 'warn')
    return null
  }
}

/** Goes to what a notification is about: the video (in its panel) or a screen. */
export function openTarget(target: NotifyTarget): void {
  const s = usePublishStore.getState()
  if ('videoId' in target) {
    s.setMode('publish')
    s.openVideo(target.videoId)
  } else s.go(target.screen)
}

/** After the workspace moved: the publisher opened another database, whose event ids start again. */
export function resyncPublishing(): void {
  usePublishStore.setState((s) => ({
    lastEventId: 0,
    videosVersion: s.videosVersion + 1,
    settingsVersion: s.settingsVersion + 1,
  }))
  void loadPublishingState()
}

async function loadPublishingState(): Promise<void> {
  try {
    const [overview, jobs, app, accounts] = await Promise.all([
      pub('overview', {}),
      pub('listJobs', { limit: 100 }),
      platform.publishing.appSettings(),
      pub('accounts', {}),
    ])
    usePublishStore.setState({
      overview,
      scheduler: overview.scheduler,
      jobs,
      app,
      login: accounts.login,
      instagramLogin: accounts.instagramLogin,
      instagramMaxSeconds: accounts.instagram.maxSeconds,
      connected: true,
      error: null,
    })
  } catch (err) {
    usePublishStore.setState({ error: errorText(err) })
  }
}

/** Mirrors the publisher (like connectExportQueue): live events, and the full state after a (re)load. */
export function connectPublishing(): () => void {
  const off = platform.publishing.onEvent(apply)
  // A notification or tray item clicked: go to the video or screen it is about.
  const offOpen = platform.publishing.onOpen(openTarget)
  void loadPublishingState()
  return () => {
    off()
    offOpen()
  }
}

/**
 * Loads one publisher query and reloads it when videos or settings change (live), or when `deps` change.
 * Keeps the last good value while reloading.
 */
export function usePublishQuery<M extends PublishingMethod>(
  method: M,
  params: PublishingParams<M>,
  opts: LiveOptions = {},
): LiveQuery<PublishingResults[M]> {
  return useLiveQuery(method, params, (p) => pub(method, p), opts)
}

interface LiveOptions {
  enabled?: boolean
  live?: 'videos' | 'settings' | 'both' | 'none'
}
interface LiveQuery<T> {
  data: T | null
  error: string | null
  loading: boolean
  reload: () => void
}

/**
 * The first `wanted` videos of a list, however many calls that takes (one call returns at most
 * LIST_VIDEOS_MAX); `total` is how many there are.
 */
export async function listVideosUpTo(
  filter: VideoFilter,
  wanted: number,
  sort: VideoSort = 'newest',
): Promise<VideoPage> {
  // By id: a video that moved between two pages meanwhile is listed once.
  const items = new Map<number, VideoPage['items'][number]>()
  for (let cursor = 0; ;) {
    const page = await pub('listVideos', {
      filter,
      sort,
      cursor,
      limit: Math.min(LIST_VIDEOS_MAX, wanted - cursor),
    })
    for (const v of page.items) items.set(v.id, v)
    if (page.nextCursor === null || page.nextCursor >= wanted) return { ...page, items: [...items.values()] }
    cursor = page.nextCursor
  }
}

/** A live list of videos: the first `wanted` of them. */
export function useVideoList(params: {
  filter: VideoFilter
  wanted: number
  sort?: VideoSort
}): LiveQuery<VideoPage> {
  return useLiveQuery('videos', params, (p) => listVideosUpTo(p.filter, p.wanted, p.sort), {})
}

function useLiveQuery<P, T>(
  name: string,
  params: P,
  fetch: (params: P) => Promise<T>,
  opts: LiveOptions,
): LiveQuery<T> {
  const live = opts.live ?? 'both'
  const videosVersion = usePublishStore((s) => (live === 'videos' || live === 'both' ? s.videosVersion : 0))
  const settingsVersion = usePublishStore((s) =>
    live === 'settings' || live === 'both' ? s.settingsVersion : 0,
  )
  const [tick, setTick] = useState(0)
  const key = JSON.stringify(params)
  // Which request the shown data answers; anything else means a newer one is on its way.
  const request = `${name}|${key}|${videosVersion}|${settingsVersion}|${tick}`
  const [state, setState] = useState<{
    request: string
    data: T | null
    error: string | null
  }>({
    request: '',
    data: null,
    error: null,
  })
  const seq = useRef(0)
  const fetchRef = useRef(fetch)
  useEffect(() => {
    fetchRef.current = fetch
  })
  useEffect(() => {
    if (opts.enabled === false) return
    const mine = ++seq.current
    const timer = setTimeout(() => {
      fetchRef
        .current(JSON.parse(key) as P)
        .then((data) => mine === seq.current && setState({ request, data, error: null }))
        .catch(
          (err: unknown) =>
            mine === seq.current && setState((s) => ({ ...s, request, error: errorText(err) })),
        )
    }, 60)
    return () => clearTimeout(timer)
  }, [key, request, opts.enabled])
  return {
    data: state.data,
    error: state.error,
    loading: state.request !== request,
    reload: () => setTick((t) => t + 1),
  }
}

/** A key that makes one click one publish job, however often it's clicked. */
export function newIdempotencyKey(): string {
  return `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * The longest Reel Instagram takes now: 90 s, or 15 min once video storage is set up (longer Reels go
 * by link through it). Follows the settings live.
 */
export function useInstagramMaxSeconds(): number {
  return usePublishStore((s) => s.instagramMaxSeconds)
}

/** "90 s", "15 min". */
export function durationLimitLabel(seconds: number): string {
  return seconds > 90 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`
}
