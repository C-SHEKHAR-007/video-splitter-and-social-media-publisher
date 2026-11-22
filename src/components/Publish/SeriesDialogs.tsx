import { useState, type ReactNode } from 'react'
import { CalendarClock, MoveHorizontal, Plus, X } from 'lucide-react'
import type { SeriesSummary } from '@shared/publishing'
import { act, pub, usePublishQuery } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Modal } from './Modal'
import { ErrorNote, FileName, PlatformMark } from './ui'
import { inputClass, when } from './format'
import { notifyUndo, snapshotPlans } from './undo'

// The publisher reads dates and times of day in the publishing timezone, so the dialog shows and fills
// them in that zone too (the computer's may differ).
const dateIn = (d: Date, zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
const timeIn = (iso: string, zone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))
const whenIn = (iso: string, zone: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))

/**
 * Times for a series, in episode order: from a date, at these times of day, every N days. By default
 * only episodes without a time, after the latest one already planned, so the order holds.
 */
export function SeriesScheduleDialog(props: { series: SeriesSummary; onClose: () => void }) {
  const zone = usePublishQuery('settings', {}, { live: 'settings' }).data?.values.TIMEZONE
  if (!zone) return null
  return <ScheduleForm {...props} zone={zone} />
}

function ScheduleForm({
  series,
  onClose,
  zone,
}: {
  series: SeriesSummary
  onClose: () => void
  zone: string
}) {
  const [startDate, setStartDate] = useState(() => dateIn(new Date(), zone))
  const [times, setTimes] = useState<string[]>(() => [series.lastAt ? timeIn(series.lastAt, zone) : '20:00'])
  const [everyDays, setEveryDays] = useState(1)
  const [mode, setMode] = useState<'after-last' | 'replan'>('after-last')
  const [fromEpisode, setFromEpisode] = useState('')
  const [facebook, setFacebook] = useState(true)
  const [instagram, setInstagram] = useState(series.instagram !== null)
  const [offset, setOffset] = useState('0')
  const [saving, setSaving] = useState(false)
  const params = {
    key: series.key,
    startDate,
    times: times.filter(Boolean),
    everyDays,
    mode,
    ...(fromEpisode ? { fromEpisode: Number(fromEpisode) } : {}),
    facebook,
    instagram,
    instagramOffsetMinutes: Math.max(-720, Math.min(720, Number.parseInt(offset, 10) || 0)),
  }
  const valid = params.times.length > 0 && (facebook || instagram) && Boolean(startDate)
  const preview = usePublishQuery(
    'seriesSchedule',
    { ...params, apply: false },
    { live: 'none', enabled: valid },
  )
  const plan = preview.data
  const shown =
    plan && plan.rows.length > 7
      ? [...plan.rows.slice(0, 5), null, plan.rows[plan.rows.length - 1]!]
      : plan?.rows

  const apply = async () => {
    setSaving(true)
    const before = await snapshotPlans(plan?.rows.map((r) => r.videoId) ?? []).catch(() => null)
    const r = await act(pub('seriesSchedule', { ...params, apply: true }))
    setSaving(false)
    if (!r) return
    const text = `${series.name}: ${r.rows.length} episode(s) scheduled`
    if (before) notifyUndo(text, before, { facebook, instagram })
    else useUiStore.getState().notify(text)
    onClose()
  }

  return (
    <Modal
      title={`Schedule ${series.name}`}
      onClose={onClose}
      width={640}
      testId="series-schedule"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<CalendarClock size={14} />}
            data-testid="series-schedule-apply"
            disabled={!valid || !plan?.rows.length || saving || preview.loading}
            onClick={() => void apply()}
          >
            Schedule {plan?.rows.length ?? 0} episode(s)
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-[13px]">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            <span className="text-muted">From</span>
            <input
              type="date"
              className={inputClass}
              data-testid="series-start"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>
          <label className="grid gap-1">
            <span className="text-muted">How often</span>
            <select
              className={inputClass}
              data-testid="series-every"
              value={everyDays}
              onChange={(e) => setEveryDays(Number(e.target.value))}
            >
              <option value={1}>Every day</option>
              <option value={2}>Every 2 days</option>
              <option value={3}>Every 3 days</option>
              <option value={7}>Once a week</option>
            </select>
          </label>
          <div className="grid gap-1">
            <span className="text-muted">At (one episode each; {zone} time)</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {times.map((t, i) => (
                <span key={i} className="flex items-center">
                  <input
                    type="time"
                    className={`${inputClass} w-[7.5rem]`}
                    data-testid="series-time"
                    value={t}
                    onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                  {times.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove this time"
                      className="ml-0.5 rounded p-1 text-faint hover:text-fg"
                      onClick={() => setTimes(times.filter((_, j) => j !== i))}
                    >
                      <X size={13} />
                    </button>
                  )}
                </span>
              ))}
              {times.length < 8 && (
                <Button
                  icon={<Plus size={13} />}
                  data-testid="series-add-time"
                  onClick={() => setTimes([...times, '09:00'])}
                >
                  Time
                </Button>
              )}
            </div>
          </div>
        </div>

        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-muted">Which episodes</legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="accent-accent"
              checked={mode === 'after-last'}
              onChange={() => setMode('after-last')}
            />
            The ones without a time, after the last one already planned
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              className="accent-accent"
              data-testid="series-replan"
              checked={mode === 'replan'}
              onChange={() => setMode('replan')}
            />
            Plan again every episode not yet sent
          </label>
          <label className="mt-1 flex items-center gap-2 text-muted">
            From episode
            <input
              className={`${inputClass} h-7 w-20`}
              inputMode="numeric"
              placeholder="first"
              data-testid="series-from-episode"
              value={fromEpisode}
              onChange={(e) => setFromEpisode(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        </fieldset>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-accent"
              checked={facebook}
              onChange={(e) => setFacebook(e.target.checked)}
            />
            <PlatformMark platform="facebook" /> Facebook
          </label>
          <label className={`flex items-center gap-2 ${series.instagram ? '' : 'opacity-50'}`}>
            <input
              type="checkbox"
              className="accent-accent"
              disabled={!series.instagram}
              checked={instagram}
              onChange={(e) => setInstagram(e.target.checked)}
            />
            <PlatformMark platform="instagram" /> Instagram
          </label>
          {instagram && (
            <label className="flex items-center gap-2 text-muted">
              <input
                className={`${inputClass} h-7 w-16`}
                inputMode="numeric"
                data-testid="series-ig-offset"
                value={offset}
                onChange={(e) => setOffset(e.target.value.replace(/[^\d-]/g, ''))}
              />
              min after Facebook
            </label>
          )}
        </div>

        <div
          className="rounded-lg border border-line bg-fg/[0.03] p-2.5"
          data-testid="series-schedule-preview"
        >
          {!valid ? (
            <p className="text-muted">Pick a date, at least one time and a platform.</p>
          ) : preview.error ? (
            <ErrorNote>{preview.error}</ErrorNote>
          ) : !plan ? (
            <p className="text-muted">Working out the times…</p>
          ) : plan.rows.length === 0 ? (
            <p className="text-muted">
              Nothing to schedule: every episode already has a time (choose “Plan again” to move them).
            </p>
          ) : (
            <ul className="grid gap-1 text-[12px]">
              {shown?.map((r, i) =>
                r ? (
                  <li
                    key={r.videoId}
                    className="flex min-w-0 items-baseline gap-2"
                    data-testid="series-schedule-row"
                  >
                    <span className="w-12 shrink-0 font-semibold text-accent-fg">
                      {r.episode !== null ? `Ep ${r.episode}` : '—'}
                    </span>
                    <FileName name={r.filename} className="min-w-0 flex-1 text-faint" />
                    <span className="shrink-0">
                      {r.facebookAt
                        ? whenIn(r.facebookAt, zone)
                        : r.instagramAt
                          ? whenIn(r.instagramAt, zone)
                          : ''}
                    </span>
                    {r.instagramAt && r.facebookAt && r.instagramAt !== r.facebookAt && (
                      <span className="shrink-0 text-muted">IG {timeIn(r.instagramAt, zone)}</span>
                    )}
                  </li>
                ) : (
                  <li key={`more-${i}`} className="text-faint">
                    … {plan.rows.length - 6} more
                  </li>
                ),
              )}
            </ul>
          )}
          {plan && plan.beyondWindow > 0 && (
            <p className="mt-2 text-[12px] text-muted">
              {plan.beyondWindow} Facebook time(s) are further ahead than Facebook schedules (29 days for
              Reels): they wait in Reel Studio and are sent when they come within range.
            </p>
          )}
          {plan && plan.skipped.length > 0 && (
            <p
              className="mt-2 text-[12px] text-warn"
              title={plan.skipped.map((s) => `${s.filename}: ${s.reason}`).join('\n')}
            >
              {plan.skipped.length} left out: {plan.skipped[0]!.reason}
              {plan.skipped.length > 1 ? ' (point here for all)' : ''}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Moves the times of posts not yet sent by the same amount, so their order stays. */
export function ShiftTimesDialog({
  ids,
  title,
  before,
  onClose,
}: {
  ids: number[]
  title?: string
  /** Extra controls at the top (a series picks "from episode N"). */
  before?: ReactNode
  onClose: () => void
}) {
  const [amount, setAmount] = useState('1')
  const [unit, setUnit] = useState<'hours' | 'days'>('days')
  const [direction, setDirection] = useState<'later' | 'earlier'>('later')
  const [facebook, setFacebook] = useState(true)
  const [instagram, setInstagram] = useState(true)
  const [saving, setSaving] = useState(false)
  const minutes =
    (direction === 'later' ? 1 : -1) * (Number.parseInt(amount, 10) || 0) * (unit === 'days' ? 1440 : 60)
  const params = { ids, minutes, facebook, instagram }
  const valid = minutes !== 0 && (facebook || instagram) && Math.abs(minutes) <= 43_200
  const preview = usePublishQuery('shiftTimes', { ...params, apply: false }, { live: 'none', enabled: valid })
  const plan = preview.data

  const apply = async () => {
    setSaving(true)
    const before = await snapshotPlans(plan?.rows.map((r) => r.videoId) ?? []).catch(() => null)
    const r = await act(pub('shiftTimes', { ...params, apply: true }))
    setSaving(false)
    if (!r) return
    const text = `Moved ${r.rows.length} post(s)`
    if (before) notifyUndo(text, before, { facebook, instagram })
    else useUiStore.getState().notify(text)
    onClose()
  }

  return (
    <Modal
      title={title ?? `Shift the times of ${ids.length} video(s)`}
      onClose={onClose}
      testId="shift-times"
      footer={
        <>
          <Button className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<MoveHorizontal size={14} />}
            data-testid="shift-apply"
            disabled={!valid || !plan?.rows.length || saving || preview.loading}
            onClick={() => void apply()}
          >
            Move {plan?.rows.length ?? 0} post(s)
          </Button>
        </>
      }
    >
      <div className="grid gap-3 text-[13px]">
        {before}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Move</span>
          <input
            className={`${inputClass} w-16`}
            inputMode="numeric"
            data-testid="shift-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
          />
          <select
            className={inputClass}
            data-testid="shift-unit"
            value={unit}
            onChange={(e) => setUnit(e.target.value as typeof unit)}
          >
            <option value="hours">hour(s)</option>
            <option value="days">day(s)</option>
          </select>
          <select
            className={inputClass}
            data-testid="shift-direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value as typeof direction)}
          >
            <option value="later">later</option>
            <option value="earlier">earlier</option>
          </select>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-accent"
              checked={facebook}
              onChange={(e) => setFacebook(e.target.checked)}
            />
            <PlatformMark platform="facebook" /> Facebook
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-accent"
              checked={instagram}
              onChange={(e) => setInstagram(e.target.checked)}
            />
            <PlatformMark platform="instagram" /> Instagram
          </label>
        </div>
        <p className="text-[12px] text-muted">
          Only posts not yet sent move; everything keeps its order. Posts already on Facebook stay where they
          are.
        </p>
        {plan && (
          <div
            className="rounded-lg border border-line bg-fg/[0.03] p-2.5 text-[12px]"
            data-testid="shift-preview"
          >
            {plan.rows.slice(0, 5).map((r) => (
              <p key={r.videoId} className="flex min-w-0 items-baseline gap-2">
                <FileName name={r.filename} className="min-w-0 flex-1 text-faint" />
                <span className="shrink-0">
                  {when((r.facebook ?? r.instagram)!.from)} → {when((r.facebook ?? r.instagram)!.to)}
                </span>
              </p>
            ))}
            {plan.rows.length > 5 && <p className="text-faint">… {plan.rows.length - 5} more</p>}
            {plan.skipped.length > 0 && (
              <p
                className="mt-1 text-warn"
                title={plan.skipped.map((s) => `${s.filename}: ${s.reason}`).join('\n')}
              >
                {plan.skipped.length} not moved: {plan.skipped[0]!.reason}
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
