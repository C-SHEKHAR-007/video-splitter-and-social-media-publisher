import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  CsvImportView,
  PublishPlan,
  PublishPlanItem,
  ScheduleOrder,
  SchedulePlanView,
  VideoPatch,
  VideoSummary,
} from '@shared/publishing'
import {
  overLimit,
  parseTags,
  planEdits,
  summarizeEdits,
  type CaptionMode,
  type PlannedEdit,
  type TagMode,
} from '@shared/captionEdits'
import {
  hasNumberTokens,
  hasVideoTokens,
  impliedTotal,
  orderForNumbering,
  type NumberingOrder,
} from '@shared/captionNumbers'
import { platform } from '@/platform'
import {
  durationLimitLabel,
  errorText,
  newIdempotencyKey,
  pub,
  useInstagramMaxSeconds,
  usePublishQuery,
  usePublishStore,
} from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Modal } from './Modal'
import { Badge, ErrorNote, FileName, Spinner } from './ui'
import { wantedOnInstagram } from './undo'
import { inputClass, instagramPlanText, toLocalInput, typedTime, when } from './format'

/** Publish plan → confirm: shows exactly what will be sent before anything is. */
export function PublishPlanDialog({
  ids,
  postNow = false,
  onClose,
}: {
  ids?: number[]
  /** Plan them as "post now"; they are only changed once this is confirmed. */
  postNow?: boolean
  onClose: () => void
}) {
  const [draft, setDraft] = useState(false)
  const [plan, setPlan] = useState<PublishPlan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [key] = useState(newIdempotencyKey)
  const [sending, setSending] = useState(false)
  const openJob = usePublishStore((s) => s.openJob)
  const idsKey = ids?.join(',') ?? ''

  useEffect(() => {
    pub('publishPreview', {
      ids: idsKey ? idsKey.split(',').map(Number) : undefined,
      draft: draft || undefined,
      postNow: postNow || undefined,
    })
      .then((p) => {
        setPlan(p)
        setError(null)
      })
      .catch((err: unknown) => setError(errorText(err)))
  }, [idsKey, draft, postNow])

  const groups: Array<[string, PublishPlanItem[]]> = plan
    ? [
        ['Publish now', plan.items.filter((i) => i.decision.kind === 'now')],
        ['Schedule on Facebook', plan.items.filter((i) => i.decision.kind === 'schedule')],
        ['Upload as private draft', plan.items.filter((i) => i.decision.kind === 'draft')],
        ['Held (sent later)', plan.items.filter((i) => i.decision.kind === 'hold')],
        [
          'Not publishable',
          plan.items.filter((i) => i.decision.kind === 'invalid' || i.decision.kind === 'skip'),
        ],
      ]
    : []

  const confirm = async () => {
    setSending(true)
    try {
      const { jobId } = await pub('publish', {
        ids: idsKey ? idsKey.split(',').map(Number) : undefined,
        draft: draft || undefined,
        postNow: postNow || undefined,
        idempotencyKey: key,
      })
      onClose()
      openJob(jobId)
    } catch (err) {
      setError(errorText(err))
      setSending(false)
    }
  }

  return (
    <Modal
      title="Publish plan"
      onClose={onClose}
      width={640}
      testId="publish-plan"
      footer={
        <>
          {ids?.length && !postNow ? (
            <label className="flex items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                className="accent-accent"
                checked={draft}
                onChange={(e) => {
                  setPlan(null)
                  setDraft(e.target.checked)
                }}
              />
              Upload as private drafts (test)
            </label>
          ) : null}
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="publish-confirm"
            disabled={!plan || sending || (plan.submits === 0 && plan.pendingReconcile === 0)}
            onClick={() => void confirm()}
          >
            {plan
              ? plan.submits
                ? `${draft ? 'Upload' : 'Publish'} ${plan.submits} on ${plan.pageLabel}`
                : plan.pendingReconcile
                  ? 'Check uploads with Facebook'
                  : 'Nothing to publish'
              : 'Publish'}
          </Button>
        </>
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!plan && !error && <Spinner label="Planning (nothing is sent)…" />}
      {plan && (
        <div className="space-y-4">
          <p className="text-muted">
            {postNow
              ? 'It goes live on Facebook as soon as it is uploaded, instead of at its time. Cancel leaves it as it is.'
              : 'Facebook schedules natively: scheduled videos are uploaded now and go live at their time, even with the app closed. Instagram posts are made by the background loop at their time.'}
          </p>
          {plan.pendingReconcile > 0 && (
            <p className="text-warn">{plan.pendingReconcile} upload(s) are checked with Facebook first.</p>
          )}
          {groups.map(([title, items]) =>
            items.length ? (
              <section key={title}>
                <h3 className="mb-1 flex items-center gap-2 font-medium">
                  {title} <Badge>{items.length}</Badge>
                </h3>
                <ul className="space-y-0.5 text-[12px]">
                  {items.slice(0, 50).map((i) => (
                    <li key={i.videoId} className="flex gap-2">
                      <span className="w-12 text-faint">#{i.videoId}</span>
                      <FileName name={i.filename} className="flex-1" />
                      <span className="text-muted">
                        {i.decision.kind === 'schedule'
                          ? when(i.decision.at)
                          : i.decision.kind === 'hold'
                            ? `${i.decision.reason}${i.decision.until ? ` (until ${when(i.decision.until)})` : ''}`
                            : i.decision.kind === 'invalid'
                              ? i.decision.reasons.join('; ')
                              : i.decision.kind === 'skip'
                                ? i.decision.reason
                                : ''}
                      </span>
                    </li>
                  ))}
                  {items.length > 50 && <li className="text-faint">… and {items.length - 50} more</li>}
                </ul>
              </section>
            ) : null,
          )}
          {plan.leftOut.length > 0 && (
            <section data-testid="plan-left-out">
              <h3 className="mb-1 flex items-center gap-2 font-medium">
                Not in this plan <Badge>{plan.leftOut.length}</Badge>
              </h3>
              <ul className="space-y-0.5 text-[12px]">
                {plan.leftOut.slice(0, 50).map((i) => (
                  <li key={i.videoId} className="flex gap-2">
                    <span className="w-12 text-faint">#{i.videoId}</span>
                    <FileName name={i.filename} className="flex-1" />
                    <span className="text-muted">{i.reason}</span>
                  </li>
                ))}
                {plan.leftOut.length > 50 && (
                  <li className="text-faint">… and {plan.leftOut.length - 50} more</li>
                )}
              </ul>
            </section>
          )}
          {plan.items.length === 0 && plan.leftOut.length === 0 && (
            <p className="text-muted">
              Nothing is ready. Give videos a time (Auto-schedule) or “Post now” first.
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}

/** Auto-schedule: fills your posting slots, with a preview first. */
export function AutoScheduleDialog({ ids, onClose }: { ids?: number[]; onClose: () => void }) {
  const [from, setFrom] = useState('')
  const [days, setDays] = useState('')
  const [order, setOrder] = useState<ScheduleOrder>('filename')
  const [reset, setReset] = useState(false)
  const [instagram, setInstagram] = useState(true)
  const igLimit = durationLimitLabel(useInstagramMaxSeconds())
  const [plan, setPlan] = useState<SchedulePlanView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const notify = useUiStore((s) => s.notify)
  const params = useMemo(
    () => ({
      ids,
      order,
      reset,
      ...(from ? { from } : {}),
      ...(Number(days) > 0 ? { days: Number(days) } : {}),
    }),
    [ids, order, reset, from, days],
  )
  useEffect(() => {
    pub('schedulePreview', params)
      .then((p) => {
        setPlan(p)
        setError(null)
      })
      .catch((err: unknown) => setError(errorText(err)))
  }, [params])

  const noCaption = plan?.rows.filter((r) => !r.hasCaption).length ?? 0
  const [saving, setSaving] = useState(false)

  const apply = async () => {
    if (saving) return
    setSaving(true)
    try {
      const applied = await pub('scheduleApply', params)
      let ig = 0
      const forInstagram = instagram ? await wantedOnInstagram(applied.rows.map((r) => r.videoId)) : []
      if (forInstagram.length)
        ig = (await pub('instagramPlan', { offsetMinutes: 0, ids: forInstagram, apply: true })).planned
      notify(
        `Scheduled ${applied.rows.length} video(s) on Facebook${instagram ? `, ${ig} on Instagram` : ''}`,
      )
      onClose()
    } catch (err) {
      setError(errorText(err))
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Auto-schedule"
      onClose={onClose}
      width={620}
      testId="auto-schedule"
      footer={
        <>
          <label className="flex items-center gap-1.5 text-muted">
            <input
              type="checkbox"
              className="accent-accent"
              checked={instagram}
              onChange={(e) => setInstagram(e.target.checked)}
            />
            Same times on Instagram (up to {igLimit})
          </label>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            data-testid="schedule-apply"
            disabled={!plan?.rows.length || saving}
            onClick={() => void apply()}
          >
            Schedule {plan?.rows.length ?? ''}
          </Button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-3">
        <label className="grid gap-1">
          <span className="text-muted">Start on</span>
          <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="grid gap-1">
          <span className="text-muted">Within days (empty = as needed)</span>
          <input
            type="number"
            min={1}
            className={inputClass}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className="text-muted">Order</span>
          <select
            className={inputClass}
            data-testid="schedule-order"
            value={order}
            onChange={(e) => setOrder(e.target.value as typeof order)}
          >
            <option value="filename">By name, A → Z (part 1 first)</option>
            <option value="filename-desc">By name, Z → A</option>
            <option value="id">Oldest first</option>
            <option value="duration">Shortest first</option>
            <option value="random">Shuffled</option>
          </select>
        </label>
        <label className="flex items-end gap-1.5 pb-1 text-muted">
          <input
            type="checkbox"
            className="accent-accent"
            checked={reset}
            onChange={(e) => setReset(e.target.checked)}
          />
          Re-plan videos that already have a time
        </label>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!plan && !error && <Spinner />}
      {plan && (
        <div>
          <p className="mb-1 font-medium">{plan.rows.length} video(s) get a time</p>
          <ul className="max-h-64 space-y-0.5 overflow-y-auto text-[12px]">
            {plan.rows.map((r) => (
              <li key={r.videoId} className="flex items-center gap-2">
                <span className="w-40 shrink-0 text-muted">{when(r.at)}</span>
                <FileName name={r.filename} className="flex-1" />
                {!r.hasCaption && (
                  <span className="shrink-0 text-warn" title="Add a caption before it’s due">
                    no caption
                  </span>
                )}
                {instagram && !r.instagramOk && (
                  <span className="shrink-0 text-faint" title={`Longer than ${igLimit}: Facebook only`}>
                    Facebook only
                  </span>
                )}
                <Badge>{r.target === 'REEL' ? 'Reel' : 'Page video'}</Badge>
              </li>
            ))}
          </ul>
          {noCaption > 0 && (
            <p className="mt-2 text-[12px] text-warn" data-testid="schedule-no-caption">
              {noCaption} of them have no caption yet: Facebook won’t take them and Instagram skips them. Add
              captions (Caption & platforms) before their time.
            </p>
          )}
          {plan.alreadyPlanned > 0 && (
            <p className="mt-2 text-[12px] text-muted">
              {plan.alreadyPlanned} already have a time or Post now and stay as they are. Tick “Re-plan videos
              that already have a time” to move them.
            </p>
          )}
          {plan.unscheduled.length > 0 && (
            <p className="mt-2 text-[12px] text-warn">
              Not scheduled: {plan.unscheduled.map((u) => `${u.filename} (${u.reason})`).join(', ')}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}

/** Caption template, hashtags and platforms for several videos at once. */
/** Most videos the numbering loads at once (listVideos' page size). */
const NUMBERING_MAX = 500

export function BulkEditDialog({
  ids,
  onClose,
  initialCaption = '',
  initialTags = [],
  applyTo,
  onApplied,
  title,
}: {
  ids: number[]
  onClose: () => void
  /** A series opens it with its saved caption and hashtags. */
  initialCaption?: string
  initialTags?: string[]
  /** Only these get the changes; numbering still counts across all `ids` (a series' unsent episodes). */
  applyTo?: number[]
  /** After Apply: what was entered (a series keeps it as its caption). */
  onApplied?: (caption: string, tags: string[]) => void
  title?: string
}) {
  const targets = applyTo ?? ids
  const templates = usePublishQuery('captionTemplates', {}, { live: 'none' })
  const sets = usePublishQuery('hashtagSets', {}, { live: 'none' })
  const [caption, setCaption] = useState(initialCaption)
  const captionRef = useRef<HTMLTextAreaElement>(null)
  // Numbered captions ("Episode {n}"): which order counts 1, 2, 3…, where it starts, and {total}.
  const [order, setOrder] = useState<NumberingOrder>('name')
  const [start, setStart] = useState('1')
  const [total, setTotal] = useState('')
  const [captionMode, setCaptionMode] = useState<CaptionMode>('replace')
  const [find, setFind] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [tagMode, setTagMode] = useState<TagMode>('replace')
  const [tags, setTags] = useState(initialTags.join(' '))
  const numbered = hasNumberTokens(caption)
  // Worked out per video (numbers, lines added to what each has, find & replace, hashtags added or
  // removed): the selected videos are loaded and every result previewed.
  const perVideo = hasVideoTokens(caption) || captionMode !== 'replace' || tagMode !== 'replace'
  const selected = usePublishQuery(
    'listVideos',
    { filter: { ids }, limit: NUMBERING_MAX },
    { live: 'none', enabled: perVideo && ids.length <= NUMBERING_MAX },
  )
  const videos = selected.data?.items
  const implied = videos ? impliedTotal(videos) : null
  const plan = useMemo(
    () =>
      perVideo && videos
        ? planEdits(
            videos,
            {
              mode: captionMode,
              text: caption,
              find,
              matchCase,
              ...(numbered
                ? {
                    numbering: {
                      order,
                      // "0" is a valid start (episode 0, a trailer); only an empty or bad entry means 1.
                      start: Math.max(
                        0,
                        Number.isFinite(Number.parseInt(start, 10)) ? Number.parseInt(start, 10) : 1,
                      ),
                      total: Number.parseInt(total, 10) || undefined,
                    },
                  }
                : {}),
            },
            { mode: tagMode, tags: parseTags(tags) },
          )
        : null,
    [perVideo, videos, captionMode, caption, find, matchCase, numbered, order, start, total, tagMode, tags],
  )
  // Counted over what Apply changes (a series' sent episodes are numbered, not edited).
  const summary = plan ? summarizeEdits(new Map([...plan].filter(([id]) => targets.includes(id)))) : null
  const insertToken = (token: string) => {
    const el = captionRef.current
    const at = el ? el.selectionStart : caption.length
    const end = el ? el.selectionEnd : caption.length
    setCaption(caption.slice(0, at) + token + caption.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }
  const [facebook, setFacebook] = useState<'keep' | 'REEL' | 'VIDEO' | 'none'>('keep')
  const [instagram, setInstagram] = useState<'keep' | 'same' | 'none'>('keep')
  const [cover, setCover] = useState<'keep' | 'middle' | 'at' | 'auto'>('keep')
  const [coverAt, setCoverAt] = useState('1')
  const igLimit = durationLimitLabel(useInstagramMaxSeconds())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const notify = useUiStore((s) => s.notify)

  const apply = async () => {
    const patch: VideoPatch = {}
    if (caption.trim()) patch.caption = caption
    if (tags.trim()) patch.hashtags = tags.split(/[\s,]+/).filter(Boolean)
    if (facebook === 'REEL' || facebook === 'VIDEO') patch.publishTarget = facebook
    if (cover === 'auto') patch.coverOffsetMs = null
    if (cover === 'at') {
      const sec = Number(coverAt)
      if (!Number.isFinite(sec) || sec < 0) {
        setError('Give the cover time in seconds, e.g. 2.5')
        return
      }
      // Past a video's end, the publisher takes its last frame.
      patch.coverOffsetMs = Math.round(sec * 1000)
    }
    if (facebook === 'none') {
      patch.action = 'SKIP'
      patch.scheduledAt = null
    }
    if (perVideo && (!plan || plan.size !== ids.length)) {
      setError(
        ids.length > NUMBERING_MAX
          ? `Numbered captions work on up to ${NUMBERING_MAX} videos at a time.`
          : 'Still loading the selected videos; try again in a moment.',
      )
      return
    }
    setSaving(true)
    try {
      // Videos already sent to a platform can't change: count them and say why.
      const skipped = new Map<number, string>()
      if (plan) {
        // Each video gets its own caption and hashtags; the rest of the patch is shared.
        delete patch.caption
        delete patch.hashtags
        for (const id of targets) {
          const p = plan.get(id)
          const own: VideoPatch = {
            ...patch,
            ...(p?.captionChanged ? { caption: p.caption } : {}),
            ...(p?.tagsChanged ? { hashtags: p.hashtags } : {}),
          }
          if (!Object.keys(own).length) continue
          // One over a limit doesn't stop the rest.
          const over = p ? overLimit(p) : null
          if (over) {
            skipped.set(id, over)
            continue
          }
          const r = await pub('bulkUpdate', { ids: [id], patch: own })
          for (const s of r.skipped) skipped.set(s.id, s.reason)
        }
      } else if (Object.keys(patch).length)
        for (const s of (await pub('bulkUpdate', { ids: targets, patch })).skipped)
          skipped.set(s.id, s.reason)
      // The middle of each video: its own time each.
      if (cover === 'middle')
        for (let i = 0; i < targets.length; i += 500) {
          const page = await pub('listVideos', { filter: { ids: targets.slice(i, i + 500) }, limit: 500 })
          for (const v of page.items) {
            if (!v.durationS) continue
            const r = await pub('bulkUpdate', {
              ids: [v.id],
              patch: { coverOffsetMs: Math.round((v.durationS * 1000) / 2 / 100) * 100 },
            })
            for (const sk of r.skipped) skipped.set(sk.id, sk.reason)
          }
        }
      const planned =
        instagram === 'same'
          ? instagramPlanText(await pub('instagramPlan', { offsetMinutes: 0, ids: targets, apply: true }))
          : null
      // Skipped, as on Facebook: with no action it would read as not planned yet, and the next
      // Auto-schedule would plan it again.
      if (instagram === 'none')
        for (const s of (await pub('bulkUpdate', { ids: targets, patch: { instagram: { action: 'SKIP' } } }))
          .skipped)
          skipped.set(s.id, s.reason)
      if (captionMode === 'replace' && tagMode === 'replace') onApplied?.(caption, parseTags(tags))
      if (skipped.size === 0) {
        notify(planned ?? `Updated ${targets.length} video(s)`)
        onClose()
        return
      }
      const [first] = skipped.entries()
      setError(
        `${skipped.size} of ${targets.length} video(s) weren’t changed${
          first ? ` (#${first[0]}: ${first[1]})` : ''
        }. The others were updated.${planned ? ` ${planned}.` : ''}`,
      )
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={title ?? `Edit ${targets.length} video(s)`}
      onClose={onClose}
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" data-testid="bulk-apply" disabled={saving} onClick={() => void apply()}>
            Apply
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="flex flex-wrap items-center gap-2 text-muted">
            <select
              className={`${inputClass} h-7`}
              aria-label="What to do with the caption"
              data-testid="bulk-caption-mode"
              value={captionMode}
              onChange={(e) => setCaptionMode(e.target.value as CaptionMode)}
            >
              <option value="replace">Replace the caption</option>
              <option value="prepend">Add a line at the start</option>
              <option value="append">Add a line at the end</option>
              <option value="find">Find and replace</option>
            </select>
            <span className="mr-auto">
              {captionMode === 'replace'
                ? '(empty = keep)'
                : captionMode === 'find'
                  ? 'Replace with:'
                  : 'Line to add:'}
            </span>
            <select
              className={`${inputClass} h-7`}
              value=""
              onChange={(e) => {
                const t = templates.data?.find((x) => String(x.id) === e.target.value)
                if (t) {
                  setCaption(t.caption)
                  if (t.hashtags.length) setTags(t.hashtags.join(' '))
                }
              }}
            >
              <option value="">Use a template…</option>
              {templates.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </span>
          {captionMode === 'find' && (
            <span className="flex flex-wrap items-center gap-2">
              <input
                className={`${inputClass} min-w-0 flex-1`}
                placeholder="Find (in every caption)"
                aria-label="Find"
                data-testid="bulk-find"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              <label className="flex items-center gap-1.5 text-[12px] text-muted">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={matchCase}
                  onChange={(e) => setMatchCase(e.target.checked)}
                />
                Match case
              </label>
            </span>
          )}
          <textarea
            ref={captionRef}
            rows={captionMode === 'replace' ? 4 : 2}
            data-testid="bulk-caption"
            className="w-full rounded-md border border-line bg-app px-2 py-1.5 focus:border-faint focus:outline-none"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
        </label>
        <div className="-mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
          <span>Number each video:</span>
          {(
            [
              ['{n}', '1, 2, 3… in the order below'],
              ['{part}', 'the part number (from the export or the file name)'],
              ['{total}', 'how many parts there are'],
            ] as const
          ).map(([token, help]) => (
            <button
              key={token}
              type="button"
              data-testid={`bulk-token-${token.slice(1, -1)}`}
              title={`Insert ${token}: ${help}`}
              className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] hover:border-faint hover:text-fg"
              onClick={() => insertToken(token)}
            >
              {token}
            </button>
          ))}
          <span className="text-faint">
            e.g. “Episode {'{n}'} 🔥” or “Part {'{part}'}/{'{total}'}”
          </span>
        </div>
        {perVideo && (
          <div
            className="grid gap-2 rounded-lg border border-accent/30 bg-accent-soft p-2.5"
            data-testid="bulk-preview"
          >
            {numbered && (
              <div className="flex flex-wrap items-end gap-3 text-[12px]" data-testid="bulk-numbering">
                <label className="grid gap-1">
                  <span className="text-muted">Count in the order of</span>
                  <select
                    className={`${inputClass} h-7`}
                    data-testid="bulk-number-order"
                    value={order}
                    onChange={(e) => setOrder(e.target.value as NumberingOrder)}
                  >
                    <option value="name">File name (part 2 before part 10)</option>
                    <option value="time">Posting time</option>
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-muted">{'{n}'} starts at</span>
                  <input
                    className={`${inputClass} h-7 w-20`}
                    data-testid="bulk-number-start"
                    inputMode="numeric"
                    value={start}
                    onChange={(e) => setStart(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
                {caption.includes('{total}') && (
                  <label className="grid gap-1">
                    <span className="text-muted">{'{total}'}</span>
                    <input
                      className={`${inputClass} h-7 w-20`}
                      data-testid="bulk-number-total"
                      inputMode="numeric"
                      placeholder={implied ? String(implied) : ''}
                      value={total}
                      onChange={(e) => setTotal(e.target.value.replace(/\D/g, ''))}
                    />
                  </label>
                )}
              </div>
            )}
            <NumberingPreview
              videos={videos}
              plan={plan}
              order={order}
              tooMany={ids.length > NUMBERING_MAX}
            />
            {summary && (
              <p className="text-[12px]" data-testid="bulk-summary">
                <span className="text-muted">
                  {summary.changed} of {targets.length} video(s) change
                </span>
                {summary.tooLong > 0 && (
                  <span className="text-warn"> · {summary.tooLong} over 2,200 characters</span>
                )}
                {summary.tooManyTags > 0 && (
                  <span className="text-warn"> · {summary.tooManyTags} over 30 hashtags (Instagram)</span>
                )}
              </p>
            )}
          </div>
        )}
        <label className="grid gap-1">
          <span className="flex flex-wrap items-center gap-2 text-muted">
            <select
              className={`${inputClass} h-7`}
              aria-label="What to do with the hashtags"
              data-testid="bulk-tag-mode"
              value={tagMode}
              onChange={(e) => setTagMode(e.target.value as TagMode)}
            >
              <option value="replace">Replace the hashtags</option>
              <option value="add">Add these hashtags</option>
              <option value="remove">Remove these hashtags</option>
            </select>
            <span className="mr-auto">{tagMode === 'replace' ? '(empty = keep)' : ''}</span>
            <select
              className={`${inputClass} h-7`}
              value=""
              onChange={(e) => {
                const s = sets.data?.find((x) => String(x.id) === e.target.value)
                if (s) setTags(s.hashtags.join(' '))
              }}
            >
              <option value="">Use a set…</option>
              {sets.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </span>
          <input
            className={inputClass}
            data-testid="bulk-tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="reels fyp funny"
          />
        </label>
        <label className="grid gap-1">
          <span className="text-muted">Facebook</span>
          <select
            className={inputClass}
            data-testid="bulk-facebook"
            value={facebook}
            onChange={(e) => setFacebook(e.target.value as typeof facebook)}
          >
            <option value="keep">Keep as it is</option>
            <option value="REEL">Post as Reels (any length)</option>
            <option value="VIDEO">Post as Page videos</option>
            <option value="none">Don’t post on Facebook</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-muted">Instagram (up to {igLimit})</span>
          <select
            className={inputClass}
            value={instagram}
            onChange={(e) => setInstagram(e.target.value as typeof instagram)}
          >
            <option value="keep">Keep as it is</option>
            <option value="same">Post at the Facebook times</option>
            <option value="none">Don’t post on Instagram</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-muted">Instagram cover</span>
          <span className="flex items-center gap-2">
            <select
              className={`${inputClass} flex-1`}
              data-testid="bulk-cover"
              value={cover}
              onChange={(e) => setCover(e.target.value as typeof cover)}
            >
              <option value="keep">Keep as it is</option>
              <option value="middle">The middle of each video</option>
              <option value="at">The frame at…</option>
              <option value="auto">Let Instagram choose</option>
            </select>
            {cover === 'at' && (
              <>
                <input
                  className={`${inputClass} w-20`}
                  data-testid="bulk-cover-at"
                  aria-label="Cover time in seconds"
                  inputMode="decimal"
                  value={coverAt}
                  onChange={(e) => setCoverAt(e.target.value)}
                />
                <span className="text-muted">s</span>
              </>
            )}
          </span>
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  )
}

/** The first captions and the last one, as they will be saved. */
function NumberingPreview(props: {
  videos: VideoSummary[] | undefined
  plan: Map<number, PlannedEdit> | null
  order: NumberingOrder
  tooMany: boolean
}) {
  if (props.tooMany)
    return (
      <p className="text-[12px] text-warn">
        Numbered captions work on up to {NUMBERING_MAX} videos at a time.
      </p>
    )
  if (!props.videos || !props.plan) return <p className="text-[12px] text-muted">Loading the videos…</p>
  const ordered = orderForNumbering(props.videos, props.order)
  const shown = ordered.length > 4 ? [...ordered.slice(0, 3), null, ordered[ordered.length - 1]!] : ordered
  return (
    <ul className="grid gap-1 text-[12px]" data-testid="bulk-number-preview">
      {shown.map((v, i) =>
        v ? (
          <li key={v.id} className="flex min-w-0 items-baseline gap-2">
            <span className="w-48 shrink-0 truncate text-faint" title={v.filename}>
              {v.filename}
            </span>
            <PreviewLine edit={props.plan?.get(v.id)} />
          </li>
        ) : (
          <li key={`gap-${i}`} className="text-faint">
            … {ordered.length - 4} more
          </li>
        ),
      )}
    </ul>
  )
}

/** One video's result: the caption on one line (line breaks as " · "), the hashtags if they change. */
function PreviewLine({ edit }: { edit: PlannedEdit | undefined }) {
  if (!edit) return null
  const changed = edit.captionChanged || edit.tagsChanged
  const text = (edit.caption ?? '').replace(/\n+/g, ' · ')
  const tags = edit.tagsChanged ? edit.hashtags.map((h) => `#${h}`).join(' ') : ''
  const full = [edit.caption ?? '', tags].filter(Boolean).join('\n\n')
  return (
    <span
      className={`min-w-0 truncate ${changed ? 'text-fg' : 'text-faint'} ${edit.tooLong || edit.tooManyTags ? 'text-warn' : ''}`}
      title={changed ? full : `Unchanged: ${full}`}
    >
      {changed ? text || '(no caption)' : `unchanged · ${text}`}
      {tags && <span className="text-accent-fg"> {tags}</span>}
    </span>
  )
}

/** CSV import: dry run first, then apply. */
export function CsvImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const [view, setView] = useState<CsvImportView | null>(null)
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notify = useUiStore((s) => s.notify)

  useEffect(() => {
    void platform.publishing.openCsv().then((t) => {
      if (t === null) onClose()
      else setText(t)
    })
  }, [onClose])
  useEffect(() => {
    if (text === null) return
    pub('importCsv', { text, dryRun: true })
      .then(setView)
      .catch((err: unknown) => setError(errorText(err)))
  }, [text])

  const apply = async () => {
    if (text === null) return
    try {
      const r = await pub('importCsv', { text, dryRun: false, partial })
      notify(
        r.applied
          ? `Updated ${r.changed} video(s), ${r.instagramChanged} Instagram post(s)`
          : 'Nothing changed',
      )
      onClose()
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <Modal
      title="Import CSV"
      onClose={onClose}
      footer={
        <>
          {view && view.errors.length > 0 && (
            <label className="flex items-center gap-1.5 text-muted">
              <input
                type="checkbox"
                className="accent-accent"
                checked={partial}
                onChange={(e) => setPartial(e.target.checked)}
              />
              Apply the valid rows only
            </label>
          )}
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={
              !view || (view.errors.length > 0 && !partial) || view.changed + view.instagramChanged === 0
            }
            onClick={() => void apply()}
          >
            Apply changes
          </Button>
        </>
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!view && !error && <Spinner label="Checking the file (nothing changes yet)…" />}
      {view && (
        <div className="space-y-2">
          <p>
            {view.rows} row(s): {view.changed} video change(s), {view.instagramChanged} Instagram change(s),{' '}
            {view.errors.length} invalid.
          </p>
          <ul className="max-h-64 space-y-1 overflow-y-auto text-[12px] text-danger">
            {view.errors.map((e) => (
              <li key={e.row}>
                Row {e.row}
                {e.videoId ? ` (#${e.videoId})` : ''}: {e.messages.join('; ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}

/** One time input (local time) bound to an ISO value. */
export function TimeInput({
  value,
  onChange,
  disabled,
  testId,
}: {
  value: string | null
  onChange: (iso: string | null) => void
  disabled?: boolean
  testId?: string
}) {
  // What is typed stays in the field; a time set from outside replaces it.
  const [typed, setTyped] = useState({ text: toLocalInput(value), value })
  if (typed.value !== value) setTyped({ text: toLocalInput(value), value })
  return (
    <input
      type="datetime-local"
      data-testid={testId}
      disabled={disabled}
      className={inputClass}
      value={typed.text}
      onChange={(e) => {
        const text = e.target.value
        const at = typedTime(text)
        setTyped({ text, value: at === undefined ? value : at })
        if (at !== undefined) onChange(at)
      }}
      // Left half typed: back to the time that is really set.
      onBlur={() => setTyped({ text: toLocalInput(value), value })}
    />
  )
}
