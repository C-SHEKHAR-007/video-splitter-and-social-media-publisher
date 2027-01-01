import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  FolderOpen,
  RotateCcw,
  Save,
  ScanSearch,
  X,
} from 'lucide-react'
import {
  INSTAGRAM_MAX_SECONDS,
  type PublishAction,
  type VideoDetail,
  type VideoPatch,
} from '@shared/publishing'
import { CAPTION_LIMIT, HASHTAG_LIMIT, hashtagCount, parseTags } from '@shared/captionEdits'
import { platform } from '@/platform'
import {
  act,
  durationLimitLabel,
  errorText,
  pub,
  useInstagramMaxSeconds,
  usePublishQuery,
  usePublishStore,
} from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { useThumbnail } from '@/hooks/useThumbnail'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { openProject } from '@/services/project/projectActions'
import { Button } from '../ui/Button'
import { TimeInput } from './dialogs'
import { LostActions } from './LostActions'
import { SidePanel } from './Modal'
import { Badge, Card, ErrorNote, PlatformMark, Spinner, StateBadge } from './ui'
import { inputClass, pastTime, when } from './format'
import { retryOne } from './retry'

const SUBMITTED = ['UPLOADING', 'FINISHING', 'PROCESSING', 'SCHEDULED', 'PUBLISHED', 'DRAFT']
const IG_LOCKED = ['UPLOADING', 'PUBLISHING', 'PUBLISHED']

export function VideoPanel() {
  const id = usePublishStore((s) => s.videoId)
  const close = () => usePublishStore.getState().openVideo(null)
  if (id === null) return null
  return (
    <SidePanel onClose={close} width={720} testId="video-panel">
      <VideoDetailView key={id} id={id} onClose={close} />
    </SidePanel>
  )
}

interface Draft {
  caption: string
  hashtags: string
  title: string
  isAiGenerated: boolean
  action: PublishAction | null
  scheduledAt: string | null
  igAction: PublishAction | null
  igAt: string | null
  target: VideoDetail['target']
  /** Instagram's cover frame (ms), null: Instagram picks one. */
  cover: number | null
}

function toDraft(v: VideoDetail): Draft {
  return {
    caption: v.caption ?? '',
    hashtags: v.hashtags.map((h) => `#${h}`).join(' '),
    title: v.title ?? '',
    isAiGenerated: v.isAiGenerated,
    action: v.action,
    scheduledAt: v.scheduledAt,
    igAction: v.instagram?.action ?? null,
    igAt: v.instagram?.scheduledAt ?? null,
    target: v.target,
    cover: v.coverOffsetMs,
  }
}

function VideoDetailView({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: v, error } = usePublishQuery('getVideo', { id })
  if (error)
    return (
      <div className="p-4">
        <ErrorNote>{error}</ErrorNote>
      </div>
    )
  if (!v)
    return (
      <div className="p-4">
        <Spinner />
      </div>
    )
  // One editor per video: newer versions from the publisher (a save, the background loop) are merged
  // into it, so what is being typed is never thrown away.
  return <VideoEditor key={v.id} v={v} onClose={onClose} />
}

function VideoEditor({ v, onClose }: { v: VideoDetail; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(v))
  const [base, setBase] = useState(v)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // What the last Save sent: counts as saved until the publisher's new version arrives.
  const [justSaved, setJustSaved] = useState<string | null>(null)
  // Changed meanwhile (by the background loop, another screen, or our own save): take the new values,
  // keep every field being edited.
  // Any change counts, not just the video's version: an Instagram-only save changes only its post.
  if (v.version !== base.version || JSON.stringify(toDraft(v)) !== JSON.stringify(toDraft(base))) {
    const before = toDraft(base)
    const now = toDraft(v)
    // After our own save: a field still as it was sent takes the saved value (the publisher may have
    // tidied it, e.g. trimmed); one changed since is an edit (even back to its old value). Otherwise:
    // a field changed from the version shown is an edit.
    const sent = justSaved ? (JSON.parse(justSaved) as Draft) : null
    const merged = { ...now }
    for (const k of Object.keys(now) as Array<keyof Draft>)
      if (sent ? draft[k] !== sent[k] : draft[k] !== before[k])
        (merged as Record<keyof Draft, unknown>)[k] = draft[k]
    setBase(v)
    setDraft(merged)
    setJustSaved(null)
    if (!sent && JSON.stringify(merged) !== JSON.stringify(now))
      setNotice(
        'This video was updated meanwhile (in the background or another screen); your edits are kept.',
      )
  }
  const setVideoDirty = usePublishStore((s) => s.setVideoDirty)
  const openVideo = usePublishStore((s) => s.openVideo)
  const notify = useUiStore((s) => s.notify)
  const root = useWorkspaceStore((s) => s.root)

  const fbLocked = SUBMITTED.includes(v.state)
  const igLocked = v.instagram ? IG_LOCKED.includes(v.instagram.state) : false
  const igMax = useInstagramMaxSeconds()
  const igPossible = (v.durationS ?? 0) <= igMax + 0.5
  // Without video storage Instagram stops at 90 s; with it, at 15 min.
  const igNeedsStorage = igMax === INSTAGRAM_MAX_SECONDS
  const longReel = (v.durationS ?? 0) > v.reelMaxDurationS + 0.05
  // Against what was last saved (still on its way back) or else the version shown.
  const dirty = JSON.stringify(draft) !== (justSaved ?? JSON.stringify(toDraft(v)))
  // Save pressed while the last save is on its way back: it goes once the new version is in.
  const queuedSave = useRef(false)
  useEffect(() => setVideoDirty(dirty), [dirty, setVideoDirty])
  useEffect(() => () => setVideoDirty(false), [setVideoDirty])
  const saveRef = useRef<() => void>(() => undefined)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveRef.current()
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && v.episode) {
        const target = e.key === 'ArrowLeft' ? v.episode.prevId : v.episode.nextId
        if (target === null) return
        e.preventDefault()
        openVideo(target)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [v.episode, openVideo])
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const description = [draft.caption.trim(), draft.hashtags.trim()].filter(Boolean).join('\n\n')
  const tagCount = hashtagCount(draft.caption, parseTags(draft.hashtags))
  const planned = (a: PublishAction | null) => a === 'POST_NOW' || a === 'SCHEDULE'
  const needsCaption =
    !draft.caption.trim() && ((!fbLocked && planned(draft.action)) || (!igLocked && planned(draft.igAction)))

  const save = async () => {
    if (saving) return
    if (justSaved !== null) {
      queuedSave.current = true
      return
    }
    if (!dirty) return
    const patch: VideoPatch = {}
    const base = toDraft(v)
    if (draft.caption !== base.caption) patch.caption = draft.caption || null
    if (draft.hashtags !== base.hashtags) patch.hashtags = draft.hashtags.split(/[\s,]+/).filter(Boolean)
    if (draft.title !== base.title) patch.title = draft.title || null
    if (draft.isAiGenerated !== base.isAiGenerated) patch.isAiGenerated = draft.isAiGenerated
    if (draft.target !== base.target) patch.publishTarget = draft.target
    if (draft.cover !== base.cover) patch.coverOffsetMs = draft.cover
    if (draft.action !== base.action || draft.scheduledAt !== base.scheduledAt) {
      patch.action = draft.action
      patch.scheduledAt = draft.action === 'SCHEDULE' ? draft.scheduledAt : null
    }
    if (draft.igAction !== base.igAction || draft.igAt !== base.igAt)
      patch.instagram = {
        action: draft.igAction,
        scheduledAt: draft.igAction === 'SCHEDULE' ? draft.igAt : null,
      }
    const past =
      (patch.scheduledAt && pastTime('Facebook', patch.scheduledAt)) ||
      (patch.instagram?.scheduledAt && pastTime('Instagram', patch.instagram.scheduledAt))
    if (past) return setSaveError(past)
    setSaving(true)
    setSaveError(null)
    try {
      await pub('updateVideo', { id: v.id, version: v.version, patch })
      setJustSaved(JSON.stringify(draft))
      // If nothing comes back (a save the publisher left as it was), don't wait for it for ever.
      setTimeout(() => setJustSaved((j) => (j === JSON.stringify(draft) ? null : j)), 4000)
      setNotice(null)
      notify('Saved')
    } catch (err) {
      const text = errorText(err)
      // Someone else saved first: the newer version arrives and is merged; the edits stay.
      setSaveError(
        /changed meanwhile/i.test(text)
          ? 'It changed meanwhile. Your edits are kept: check them and press Save again.'
          : text,
      )
    } finally {
      setSaving(false)
    }
  }

  /**
   * A platform switched on gets a time: the other platform's, if it has one (they go out together),
   * else the next free posting slot (an hour from now until the publisher answers).
   */
  const turnOn = (platform: 'facebook' | 'instagram') => {
    const known =
      platform === 'facebook' ? (draft.scheduledAt ?? draft.igAt) : (draft.igAt ?? draft.scheduledAt)
    const provisional = known ?? new Date(Date.now() + 3_600_000).toISOString()
    if (platform === 'facebook') set({ action: 'SCHEDULE', scheduledAt: provisional })
    else set({ igAction: 'SCHEDULE', igAt: provisional })
    if (known) return
    void (async () => {
      try {
        const at =
          platform === 'facebook'
            ? (await pub('schedulePreview', { ids: [v.id] })).rows.find((r) => r.videoId === v.id)?.at
            : (await pub('instagramSchedule', { ids: [v.id], apply: false })).rows[0]?.at
        if (!at) return
        // Only if the time wasn't changed meanwhile.
        setDraft((d) =>
          platform === 'facebook'
            ? d.action === 'SCHEDULE' && d.scheduledAt === provisional
              ? { ...d, scheduledAt: at }
              : d
            : d.igAction === 'SCHEDULE' && d.igAt === provisional
              ? { ...d, igAt: at }
              : d,
        )
      } catch {
        /* the hour from now stays */
      }
    })()
  }

  // Ctrl+S runs the latest save (it closes over this render's draft).
  useEffect(() => {
    saveRef.current = () => void save()
  })
  // The queued save, once the last one's version is in.
  useEffect(() => {
    if (!queuedSave.current || justSaved !== null) return
    queuedSave.current = false
    saveRef.current()
  }, [justSaved])

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        {v.episode && (
          <span className="flex shrink-0 items-center">
            <button
              type="button"
              aria-label="Previous episode"
              title="Previous episode (Alt+←)"
              data-testid="video-prev"
              disabled={v.episode.prevId === null}
              className="rounded p-1 text-muted hover:text-fg disabled:opacity-30"
              onClick={() => v.episode?.prevId && openVideo(v.episode.prevId)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              aria-label="Next episode"
              title="Next episode (Alt+→)"
              data-testid="video-next"
              disabled={v.episode.nextId === null}
              className="rounded p-1 text-muted hover:text-fg disabled:opacity-30"
              onClick={() => v.episode?.nextId && openVideo(v.episode.nextId)}
            >
              <ChevronRight size={16} />
            </button>
          </span>
        )}
        <h2
          className="min-w-0 truncate text-[15px] font-semibold"
          title={
            v.episode
              ? `${v.episode.label} · ${v.episode.index + 1} of ${v.episode.count} · ${v.filename}`
              : `${v.source ? `Part ${v.source.part}/${v.source.total} · ` : ''}${v.filename}`
          }
          data-testid="video-title"
        >
          {v.episode ? (
            <>
              {v.episode.label}
              <span className="ml-2 text-[12px] font-normal text-muted">
                {v.episode.index + 1} of {v.episode.count} · {v.filename}
              </span>
            </>
          ) : (
            <>
              {v.source ? `Part ${v.source.part}/${v.source.total} · ` : ''}
              {v.filename}
            </>
          )}
        </h2>
        <Badge>{v.target === 'REEL' ? 'Reel' : 'Page video'}</Badge>
        <button
          type="button"
          aria-label="Close"
          className="ml-auto text-muted hover:text-fg"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[220px_minmax(0,1fr)] gap-4 overflow-y-auto p-4">
        <div className="space-y-3">
          <div className="aspect-[9/16] overflow-hidden rounded-lg border border-line bg-black">
            {v.fileExists ? (
              <video
                src={platform.mediaUrl(v.filePath)}
                controls
                className="h-full w-full object-contain"
                data-testid="video-player"
              />
            ) : (
              <p className="p-3 text-[12px] text-danger">The file is missing: {v.filePath}</p>
            )}
          </div>
          <dl className="space-y-1 text-[12px] text-muted">
            <div className="flex justify-between">
              <dt>Length</dt>
              <dd>{v.durationS?.toFixed(1)} s</dd>
            </div>
            <div className="flex justify-between">
              <dt>Size</dt>
              <dd>
                {v.width}×{v.height}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Codecs</dt>
              <dd>
                {v.media.videoCodec}/{v.media.audioCodec ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>File</dt>
              <dd>{(v.media.fileSize / 1e6).toFixed(1)} MB</dd>
            </div>
          </dl>
          {v.source && (
            <Button
              className="w-full justify-center"
              icon={<FolderOpen size={14} />}
              onClick={() =>
                void platform.openFolder(`${root}/${v.source!.project}/exports/${v.source!.run}`)
              }
            >
              Show export run
            </Button>
          )}
          {v.source && (
            <Button
              className="w-full justify-center"
              icon={<Clapperboard size={14} />}
              title="Open the project this part was exported from"
              onClick={() => {
                usePublishStore.getState().openVideo(null)
                usePublishStore.getState().setMode('studio')
                void openProject(`${root}/${v.source!.project}/project.reelproj`)
              }}
            >
              Open project in Studio
            </Button>
          )}
          <Button
            className="w-full justify-center"
            icon={<ScanSearch size={14} />}
            title="Measure the file again (after it was edited) and re-check the specs"
            onClick={() => void act(pub('recheck', { ids: [v.id] }), 'Checking the file again…')}
          >
            Recheck file
          </Button>
          {v.specIssues.length > 0 && (
            <ul className="space-y-1 text-[12px]">
              {v.specIssues.map((i) => (
                <li key={i.code} className={i.blocking ? 'text-danger' : 'text-warn'}>
                  {i.message}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2" data-testid="post-on">
            <span className="text-[12px] text-muted">Post on</span>
            <PlatformChip
              platform="facebook"
              on={draft.action !== null && draft.action !== 'SKIP'}
              locked={fbLocked}
              onToggle={(on) => (on ? turnOn('facebook') : set({ action: 'SKIP', scheduledAt: null }))}
            />
            <PlatformChip
              platform="instagram"
              on={draft.igAction !== null && draft.igAction !== 'SKIP'}
              locked={igLocked}
              disabledReason={
                !igPossible
                  ? igNeedsStorage
                    ? `Longer than ${durationLimitLabel(igMax)}: set up video storage (Instagram screen) to post it`
                    : `Longer than ${durationLimitLabel(igMax)}: Instagram doesn’t take it`
                  : undefined
              }
              onToggle={(on) => (on ? turnOn('instagram') : set({ igAction: 'SKIP', igAt: null }))}
            />
            <span className="text-[11px] text-faint">
              Each platform has its own time below; Save to keep.
            </span>
          </div>
          <Card title="Caption">
            <textarea
              data-testid="caption-input"
              rows={5}
              className="w-full resize-y rounded-md border border-line bg-app px-2 py-1.5 focus:border-faint focus:outline-none"
              value={draft.caption}
              onChange={(e) => set({ caption: e.target.value })}
            />
            <input
              aria-label="Hashtags"
              className={`${inputClass} mt-2 w-full`}
              placeholder="#reels #fyp"
              value={draft.hashtags}
              onChange={(e) => set({ hashtags: e.target.value })}
            />
            <div className="mt-2 flex items-center gap-3">
              <input
                aria-label="Title"
                className={`${inputClass} flex-1`}
                placeholder="Title (Page videos)"
                value={draft.title}
                onChange={(e) => set({ title: e.target.value })}
              />
              <label className="flex items-center gap-1.5 text-muted">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={draft.isAiGenerated}
                  onChange={(e) => set({ isAiGenerated: e.target.checked })}
                />
                Made with AI
              </label>
            </div>
            <p className="mt-1 flex items-center gap-2 text-[11px]">
              {needsCaption && (
                <span className="text-warn" data-testid="needs-caption">
                  Planned without a caption: Facebook won’t take it and Instagram skips it.
                </span>
              )}
              <span
                className={`ml-auto ${description.length > CAPTION_LIMIT ? 'text-danger' : 'text-faint'}`}
              >
                {description.length}/{CAPTION_LIMIT}
              </span>
              <span
                data-testid="hashtag-count"
                title="Instagram takes at most 30 hashtags, counting those in the caption"
                className={tagCount > HASHTAG_LIMIT ? 'text-danger' : 'text-faint'}
              >
                · {tagCount}/{HASHTAG_LIMIT} #
              </span>
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <Preview platform="facebook" text={description} />
              <Preview platform="instagram" text={description} />
            </div>
          </Card>

          <Card
            title={
              <span className="flex items-center gap-1.5">
                <PlatformMark platform="facebook" /> Facebook
              </span>
            }
            action={<StateBadge state={v.state} overdue={v.overdue} />}
          >
            {!fbLocked && (
              <div className="mb-2 flex items-center gap-2 text-[12px]">
                <span className="text-muted">Post as</span>
                <select
                  aria-label="Post as"
                  data-testid="fb-target"
                  className={inputClass}
                  value={draft.target}
                  onChange={(e) => set({ target: e.target.value as Draft['target'] })}
                >
                  <option value="REEL">Reel</option>
                  <option value="VIDEO">Page video</option>
                </select>
              </div>
            )}
            {!fbLocked && draft.target === 'REEL' && longReel && (
              <p className="mb-2 text-[12px] text-warn" data-testid="long-reel-note">
                {Math.round(v.durationS ?? 0)} s is longer than the {v.reelMaxDurationS} s Reel length Meta
                documents for its API. Facebook usually takes it; if it refuses, post it as a Page video.
              </p>
            )}
            <PostEditor
              locked={fbLocked}
              action={draft.action}
              at={draft.scheduledAt}
              onChange={(action, at) => set({ action, scheduledAt: at })}
              testPrefix="fb"
            />
            <PostFacts
              lines={[
                v.publishedAt ? `Live since ${when(v.publishedAt)}` : null,
                v.state === 'SCHEDULED'
                  ? v.overdue
                    ? `Was due ${when(v.scheduledAt)}; Facebook hasn’t confirmed it is live (Check with Facebook)`
                    : `Goes live ${when(v.scheduledAt)} (scheduled on Facebook)`
                  : v.overdue
                    ? `Missed its time (${when(v.scheduledAt)}): it was not posted. Pick a new time, or decide on Home.`
                    : null,
                v.lastError ? `Last error: ${v.lastError}` : null,
              ]}
              link={v.fbPermalink}
            />
            {v.lost && (
              <div className="mt-2">
                <LostActions id={v.id} platform="facebook" />
              </div>
            )}
            {((v.state === 'FAILED' && !v.lost) || v.state === 'DRAFT') && (
              <Button
                className="mt-2"
                icon={<RotateCcw size={13} />}
                onClick={() =>
                  void retryOne('facebook', { id: v.id, lost: v.lost, draft: v.state === 'DRAFT' })
                }
              >
                Retry
              </Button>
            )}
          </Card>

          <Card
            title={
              <span className="flex items-center gap-1.5">
                <PlatformMark platform="instagram" /> Instagram
              </span>
            }
            action={
              v.instagram ? <StateBadge state={v.instagram.state} overdue={v.instagram.overdue} /> : null
            }
          >
            {igPossible ? (
              <>
                <PostEditor
                  locked={igLocked}
                  action={draft.igAction}
                  at={draft.igAt}
                  onChange={(igAction, igAt) => set({ igAction, igAt })}
                  testPrefix="ig"
                  hint={
                    v.instagram?.state === 'UPLOADED'
                      ? 'Prepared already: moving it keeps the upload.'
                      : undefined
                  }
                />
                <CoverPicker
                  path={v.filePath}
                  exists={v.fileExists}
                  durationS={v.durationS}
                  value={draft.cover}
                  locked={igLocked || v.instagram?.state === 'UPLOADED'}
                  onChange={(cover) => set({ cover })}
                />
                <PostFacts
                  lines={[
                    v.instagram?.overdue
                      ? `Missed its time (${when(v.instagram.scheduledAt)}): it was not posted. Pick a new time, or decide on Home.`
                      : null,
                    v.instagram?.publishedAt ? `Live since ${when(v.instagram.publishedAt)}` : null,
                    v.instagram?.lastError ? `Last error: ${v.instagram.lastError}` : null,
                    v.instagramReady ? 'Made in Reel Studio: no re-encode needed.' : null,
                  ]}
                  link={v.instagram?.permalink ?? null}
                />
                {v.instagram?.lost && (
                  <div className="mt-2">
                    <LostActions id={v.id} platform="instagram" />
                  </div>
                )}
                {v.instagram?.state === 'FAILED' && !v.instagram.lost && (
                  <Button
                    className="mt-2"
                    icon={<RotateCcw size={13} />}
                    onClick={() => void retryOne('instagram', { id: v.id, lost: v.instagram?.lost ?? false })}
                  >
                    Retry
                  </Button>
                )}
              </>
            ) : (
              <p className="text-muted">
                {igNeedsStorage
                  ? `Instagram takes Reels up to ${durationLimitLabel(igMax)} as a direct upload. Set up video storage (Instagram screen) to post longer ones by link; until then this one goes to Facebook only.`
                  : `Instagram takes Reels up to ${durationLimitLabel(igMax)}; this one goes to Facebook only.`}
              </p>
            )}
          </Card>

          {v.metrics.length > 0 && (
            <Card title="Performance">
              <div className="grid grid-cols-2 gap-3">
                {(['facebook', 'instagram'] as const).map((p) => {
                  const m = v.metrics.find((x) => x.platform === p)
                  return m ? (
                    <div key={p} className="rounded-lg border border-line p-2.5">
                      <p className="mb-1 flex items-center gap-1.5 text-[12px] text-muted">
                        <PlatformMark platform={p} size={12} /> {when(m.capturedAt)}
                      </p>
                      <dl className="grid grid-cols-2 gap-x-2 text-[12px]">
                        {Object.entries(m.metrics)
                          .slice(0, 8)
                          .map(([k, n]) => (
                            <div key={k} className="contents">
                              <dt className="truncate text-faint">{k.replaceAll('_', ' ')}</dt>
                              <dd className="text-right tabular-nums">{n.toLocaleString()}</dd>
                            </div>
                          ))}
                      </dl>
                    </div>
                  ) : null
                })}
              </div>
            </Card>
          )}

          <Card title="History">
            <ul className="space-y-1 text-[12px]">
              {[
                ...v.activity.map((a) => ({ at: a.at, text: a.message, tone: a.action })),
                ...v.attempts.map((a) => ({
                  at: a.at,
                  text: `${a.platform} ${a.step}: ${a.outcome}${a.detail ? ` (${a.detail})` : ''}`,
                  tone: a.outcome,
                })),
              ]
                .sort((a, b) => b.at.localeCompare(a.at))
                .slice(0, 40)
                .map((e, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="w-36 shrink-0 text-faint">{when(e.at)}</span>
                    <span
                      className={
                        e.tone === 'failed' || e.tone === 'fatal' || e.tone === 'permanent'
                          ? 'text-danger'
                          : ''
                      }
                    >
                      {e.text}
                    </span>
                  </li>
                ))}
            </ul>
          </Card>
        </div>
      </div>
      <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3">
        {saveError ? (
          <span className="min-w-0 flex-1 truncate text-danger" title={saveError}>
            {saveError}
          </span>
        ) : notice && dirty ? (
          <span
            className="min-w-0 flex-1 truncate text-[12px] text-info"
            data-testid="video-merged"
            title={notice}
          >
            {notice}
          </span>
        ) : null}
        <Button className="ml-auto" onClick={() => setDraft(toDraft(v))} disabled={!dirty}>
          Undo changes
        </Button>
        <Button
          variant="primary"
          icon={<Save size={14} />}
          data-testid="video-save"
          disabled={!dirty || saving}
          onClick={() => void save()}
        >
          Save
        </Button>
      </footer>
    </>
  )
}

function PostEditor({
  locked,
  action,
  at,
  onChange,
  hint,
  testPrefix,
}: {
  locked: boolean
  action: PublishAction | null
  at: string | null
  onChange: (action: PublishAction | null, at: string | null) => void
  hint?: string
  testPrefix: string
}) {
  if (locked) return <p className="text-muted">Already handed to Meta; it can’t be changed here.</p>
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          data-testid={`${testPrefix}-action`}
          className={inputClass}
          value={action ?? ''}
          onChange={(e) => {
            const a = (e.target.value || null) as PublishAction | null
            onChange(a, a === 'SCHEDULE' ? (at ?? new Date(Date.now() + 3_600_000).toISOString()) : null)
          }}
        >
          <option value="">Not planned</option>
          <option value="SCHEDULE">Schedule</option>
          <option value="POST_NOW">Post now</option>
          <option value="SKIP">Skip</option>
        </select>
        {action === 'SCHEDULE' && (
          <TimeInput testId={`${testPrefix}-time`} value={at} onChange={(iso) => onChange(action, iso)} />
        )}
      </div>
      {hint && <p className="mt-1 text-[11px] text-faint">{hint}</p>}
    </div>
  )
}

function PostFacts({ lines, link }: { lines: Array<string | null>; link: string | null }) {
  const shown = lines.filter(Boolean)
  return (
    <div className="mt-2 space-y-0.5 text-[12px] text-muted">
      {shown.map((l) => (
        <p key={l}>{l}</p>
      ))}
      {link && (
        <button
          type="button"
          className="flex items-center gap-1 text-accent-fg hover:underline"
          onClick={() => void platform.publishing.openExternal(link)}
        >
          <ExternalLink size={12} /> Open the post
        </button>
      )}
    </div>
  )
}

function Preview({ platform: p, text }: { platform: 'facebook' | 'instagram'; text: string }) {
  const limit = p === 'instagram' ? 125 : 160
  return (
    <div className="rounded-lg border border-line bg-app/60 p-2.5">
      <p className="mb-1 flex items-center gap-1.5 text-[11px] text-faint">
        <PlatformMark platform={p} size={12} /> as shown before “more”
      </p>
      <p className="whitespace-pre-wrap break-words text-[12px]">
        {text.length > limit
          ? `${text.slice(0, limit)}… `
          : text || <span className="text-faint">No caption</span>}
        {text.length > limit && <span className="text-faint">more</span>}
      </p>
    </div>
  )
}

/** On/off for one platform: on = planned (a time you can change below), off = skipped there. */
function PlatformChip(props: {
  platform: 'facebook' | 'instagram'
  on: boolean
  locked: boolean
  disabledReason?: string
  onToggle: (on: boolean) => void
}) {
  const name = props.platform === 'facebook' ? 'Facebook' : 'Instagram'
  const disabled = props.locked || Boolean(props.disabledReason)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.on}
      data-testid={`post-on-${props.platform}`}
      disabled={disabled}
      title={
        props.locked
          ? `Already handed to ${name}`
          : (props.disabledReason ?? (props.on ? `Don’t post on ${name}` : `Post on ${name}`))
      }
      onClick={() => props.onToggle(!props.on)}
      className={`flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors disabled:opacity-50 ${
        props.on ? 'border-accent/60 bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg'
      }`}
    >
      <PlatformMark platform={props.platform} size={12} />
      {name}
      <span className="text-[11px] text-faint">{props.on ? 'on' : 'off'}</span>
    </button>
  )
}

/**
 * The Reel's cover on Instagram: a frame of the video (PLAN rev 23). Fixed once the post is prepared.
 * Facebook picks its own cover (it can be changed on Facebook).
 */
function CoverPicker(props: {
  path: string
  exists: boolean
  durationS: number | null
  value: number | null
  locked: boolean
  onChange: (ms: number | null) => void
}) {
  const duration = props.durationS ?? 0
  const lastMs = Math.max(0, Math.floor(duration * 1000) - 100)
  const ms = props.value === null ? null : Math.min(props.value, lastMs)
  // The preview follows the slider, a little behind, so dragging doesn't ask for every frame.
  const [shown, setShown] = useState(ms)
  useEffect(() => {
    const t = setTimeout(() => setShown(ms), 150)
    return () => clearTimeout(t)
  }, [ms])
  const thumb = useThumbnail(props.path, (shown ?? 0) / 1000, 160, 'high')
  if (!duration || !props.exists) return null
  return (
    <div className="mt-3 border-t border-line pt-3" data-testid="cover-picker">
      <div className="mb-1.5 flex items-center gap-2 text-[12px]">
        <span className="font-medium">Cover</span>
        <span className="text-faint">
          {ms === null ? 'Instagram chooses' : `frame at ${(ms / 1000).toFixed(1)} s`}
          {props.locked ? ' · fixed now that the post is prepared' : ''}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <div
          className="h-24 w-[54px] shrink-0 overflow-hidden rounded-md border border-line bg-app"
          data-media
        >
          {ms !== null && thumb && (
            <img src={thumb} alt="Cover" className="h-full w-full object-cover" draggable={false} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <input
            type="range"
            aria-label="Cover frame"
            data-testid="cover-slider"
            className="w-full accent-accent"
            min={0}
            max={lastMs}
            step={100}
            disabled={props.locked}
            value={ms ?? 0}
            onChange={(e) => props.onChange(Number(e.target.value))}
          />
          <div className="mt-1 flex gap-2 text-[12px]">
            <button
              type="button"
              className="text-accent-fg hover:underline disabled:opacity-40"
              disabled={props.locked}
              data-testid="cover-middle"
              onClick={() => props.onChange(Math.round(lastMs / 2 / 100) * 100)}
            >
              Middle
            </button>
            <button
              type="button"
              className="text-muted hover:underline disabled:opacity-40"
              disabled={props.locked || ms === null}
              data-testid="cover-auto"
              onClick={() => props.onChange(null)}
            >
              Let Instagram choose
            </button>
          </div>
          <p className="mt-1 text-[11px] text-faint">
            Facebook picks its own cover; you can change it on Facebook.
          </p>
        </div>
      </div>
    </div>
  )
}
