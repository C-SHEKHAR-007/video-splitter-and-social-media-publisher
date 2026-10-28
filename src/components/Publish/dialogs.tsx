import { useEffect, useMemo, useState } from 'react'
import type {
  CsvImportView,
  PublishPlan,
  PublishPlanItem,
  ScheduleOrder,
  SchedulePlanView,
  VideoPatch,
} from '@shared/publishing'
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
import { inputClass, toLocalInput, fromLocalInput, when } from './format'

/** Publish plan → confirm: shows exactly what will be sent before anything is. */
export function PublishPlanDialog({ ids, onClose }: { ids?: number[]; onClose: () => void }) {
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
    })
      .then((p) => {
        setPlan(p)
        setError(null)
      })
      .catch((err: unknown) => setError(errorText(err)))
  }, [idsKey, draft])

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
          {ids?.length ? (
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
            Facebook schedules natively: scheduled videos are uploaded now and go live at their time, even
            with the app closed. Instagram posts are made by the background loop at their time.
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

  const apply = async () => {
    try {
      const applied = await pub('scheduleApply', params)
      let ig = 0
      if (instagram && applied.rows.length)
        ig = (
          await pub('instagramPlan', {
            offsetMinutes: 0,
            ids: applied.rows.map((r) => r.videoId),
            apply: true,
          })
        ).planned
      notify(
        `Scheduled ${applied.rows.length} video(s) on Facebook${instagram ? `, ${ig} on Instagram` : ''}`,
      )
      onClose()
    } catch (err) {
      setError(errorText(err))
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
            disabled={!plan?.rows.length}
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
export function BulkEditDialog({ ids, onClose }: { ids: number[]; onClose: () => void }) {
  const templates = usePublishQuery('captionTemplates', {}, { live: 'none' })
  const sets = usePublishQuery('hashtagSets', {}, { live: 'none' })
  const [caption, setCaption] = useState('')
  const [tags, setTags] = useState('')
  const [facebook, setFacebook] = useState<'keep' | 'REEL' | 'VIDEO' | 'none'>('keep')
  const [instagram, setInstagram] = useState<'keep' | 'same' | 'none'>('keep')
  const igLimit = durationLimitLabel(useInstagramMaxSeconds())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const notify = useUiStore((s) => s.notify)

  const apply = async () => {
    const patch: VideoPatch = {}
    if (caption.trim()) patch.caption = caption
    if (tags.trim()) patch.hashtags = tags.split(/[\s,]+/).filter(Boolean)
    if (facebook === 'REEL' || facebook === 'VIDEO') patch.publishTarget = facebook
    if (facebook === 'none') {
      patch.action = 'SKIP'
      patch.scheduledAt = null
    }
    setSaving(true)
    try {
      // Videos already sent to a platform can't change: count them and say why.
      const skipped = new Map<number, string>()
      if (Object.keys(patch).length)
        for (const s of (await pub('bulkUpdate', { ids, patch })).skipped) skipped.set(s.id, s.reason)
      if (instagram === 'same') await pub('instagramPlan', { offsetMinutes: 0, ids, apply: true })
      if (instagram === 'none')
        for (const s of (await pub('bulkUpdate', { ids, patch: { instagram: { action: null } } })).skipped)
          skipped.set(s.id, s.reason)
      if (skipped.size === 0) {
        notify(`Updated ${ids.length} video(s)`)
        onClose()
        return
      }
      const [first] = skipped.entries()
      setError(
        `${skipped.size} of ${ids.length} video(s) weren’t changed${
          first ? ` (#${first[0]}: ${first[1]})` : ''
        }. The others were updated.`,
      )
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`Edit ${ids.length} video(s)`}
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
          <span className="flex items-center justify-between text-muted">
            Caption (empty = keep)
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
          <textarea
            rows={4}
            className="w-full rounded-md border border-line bg-app px-2 py-1.5 focus:border-faint focus:outline-none"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
        </label>
        <label className="grid gap-1">
          <span className="flex items-center justify-between text-muted">
            Hashtags (empty = keep)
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
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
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
  return (
    <input
      type="datetime-local"
      data-testid={testId}
      disabled={disabled}
      className={inputClass}
      value={toLocalInput(value)}
      onChange={(e) => onChange(fromLocalInput(e.target.value))}
    />
  )
}
