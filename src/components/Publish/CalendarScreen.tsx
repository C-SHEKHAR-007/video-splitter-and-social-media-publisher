import { useMemo, useState } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight } from 'lucide-react'
import type { CalendarEntry, SocialPlatform, VideoPatch } from '@shared/publishing'
import { errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { AutoScheduleDialog } from './dialogs'
import { ErrorNote, PageHeader, PlatformMark, Spinner } from './ui'
import { inputClass, overdueLabel, stateLabel } from './format'
import { notifyUndo, snapshotPlans } from './undo'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** Posts this close to another one are flagged after a move. */
const CLASH_MS = 10 * 60_000
/** Series stripes: theme colours, so they read in light and dark. */
const SERIES_COLOURS = [
  'var(--color-accent)',
  'var(--color-info)',
  'var(--color-ok)',
  'var(--color-warn)',
  'var(--color-video)',
]

/** At least ten minutes ahead (Meta's minimum lead time). */
function inFuture(at: Date): boolean {
  return at.getTime() >= Date.now() + 10 * 60_000
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
/** n calendar days later at the same clock time (24 h steps drift by an hour across a DST change). */
function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())
}
function startOfWeek(d: Date): Date {
  const s = startOfDay(d)
  return addDays(s, -((s.getDay() + 6) % 7))
}

/** The series name in "Kismat Ki Aankh · Ep 7". */
const seriesOfLabel = (label: string | null) => (label ? label.split(' · Ep ')[0]! : null)

function colourOf(series: string | null): string | null {
  if (!series) return null
  let h = 0
  for (const c of series) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return SERIES_COLOURS[h % SERIES_COLOURS.length]!
}

/** One episode at one time: Facebook and Instagram together when they go out at the same minute. */
interface Chip {
  key: string
  videoId: number
  at: string
  label: string | null
  filename: string
  entries: CalendarEntry[]
  movable: boolean
}

function chipsOf(entries: CalendarEntry[]): Chip[] {
  const map = new Map<string, Chip>()
  for (const e of entries) {
    const key = `${e.videoId}@${e.at.slice(0, 16)}`
    const chip = map.get(key)
    if (chip) {
      chip.entries.push(e)
      chip.movable = chip.movable && e.movable
    } else
      map.set(key, {
        key,
        videoId: e.videoId,
        at: e.at,
        label: e.label,
        filename: e.filename,
        entries: [e],
        movable: e.movable,
      })
  }
  return [...map.values()].sort((a, b) => a.at.localeCompare(b.at))
}

/**
 * Month and week views of both platforms. Drag a planned post to another day to move it (it keeps
 * its time of day); a post going out on both platforms at once moves as one.
 */
export function CalendarScreen() {
  const [view, setView] = useState<'month' | 'week'>('month')
  const [anchor, setAnchor] = useState(() => new Date())
  const [schedule, setSchedule] = useState(false)
  const [platform, setPlatform] = useState<SocialPlatform | 'all'>('all')
  const [series, setSeries] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const notify = useUiStore((s) => s.notify)
  const values = usePublishQuery('settings', {}, { live: 'settings' }).data?.values
  const slotList = (v?: string) =>
    (v ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .join(' · ')
  const slots = [
    slotList(values?.REEL_SLOTS) && `Reels ${slotList(values?.REEL_SLOTS)}`,
    slotList(values?.VIDEO_SLOTS) && `Page videos ${slotList(values?.VIDEO_SLOTS)}`,
  ]
    .filter(Boolean)
    .join('; ')

  const { from, days } = useMemo(() => {
    if (view === 'week') return { from: startOfWeek(anchor), days: 7 }
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    return { from: startOfWeek(first), days: 42 }
  }, [view, anchor])
  const to = addDays(from, days)
  const { data, error } = usePublishQuery('calendar', { from: from.toISOString(), to: to.toISOString() })

  const seriesNames = useMemo(
    () =>
      [
        ...new Set((data ?? []).map((e) => seriesOfLabel(e.label)).filter((n): n is string => Boolean(n))),
      ].sort(),
    [data],
  )
  const byDay = useMemo(() => {
    const shown = (data ?? []).filter(
      (e) =>
        (platform === 'all' || e.platform === platform) && (!series || seriesOfLabel(e.label) === series),
    )
    const map = new Map<string, CalendarEntry[]>()
    for (const e of shown) {
      const key = startOfDay(new Date(e.at)).toDateString()
      map.set(key, [...(map.get(key) ?? []), e])
    }
    return new Map([...map].map(([k, list]) => [k, chipsOf(list)]))
  }, [data, platform, series])

  const move = async (chip: Chip, day: Date) => {
    const old = new Date(chip.at)
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes())
    if (!inFuture(at)) {
      notify('Pick a day in the future', 'warn')
      return
    }
    const platforms = chip.entries.filter((e) => e.movable).map((e) => e.platform)
    const patch: VideoPatch = {}
    if (platforms.includes('facebook'))
      Object.assign(patch, { action: 'SCHEDULE', scheduledAt: at.toISOString() })
    if (platforms.includes('instagram'))
      patch.instagram = { action: 'SCHEDULE', scheduledAt: at.toISOString() }
    try {
      const before = await snapshotPlans([chip.videoId])
      const r = await pub('bulkUpdate', { ids: [chip.videoId], patch })
      if (r.skipped[0]) {
        notify(r.skipped[0].reason, 'warn')
        return
      }
      // Another post at (nearly) the same time: allowed, but worth knowing.
      const clash = (data ?? []).find(
        (e) => e.videoId !== chip.videoId && Math.abs(Date.parse(e.at) - at.getTime()) < CLASH_MS,
      )
      notifyUndo(
        `Moved to ${at.toLocaleString()}${clash ? ` · ${clash.label ?? clash.filename} goes out at the same time` : ''}`,
        before,
        { facebook: platforms.includes('facebook'), instagram: platforms.includes('instagram') },
      )
    } catch (err) {
      notify(errorText(err), 'warn')
    }
  }

  const step = (n: number) =>
    setAnchor((a) => (view === 'week' ? addDays(a, n * 7) : new Date(a.getFullYear(), a.getMonth() + n, 1)))
  const todayStart = startOfDay(new Date())
  const today = todayStart.toDateString()

  return (
    <div data-testid="publish-calendar">
      <PageHeader
        title="Calendar"
        sub={`${slots ? `Posting slots: ${slots} · ` : ''}times in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
        actions={
          <>
            <div className="w-40">
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  { value: 'month', label: 'Month' },
                  { value: 'week', label: 'Week' },
                ]}
              />
            </div>
            <Button aria-label="Previous" icon={<ChevronLeft size={14} />} onClick={() => step(-1)} />
            <Button onClick={() => setAnchor(new Date())}>Today</Button>
            <Button aria-label="Next" icon={<ChevronRight size={14} />} onClick={() => step(1)} />
            <Button variant="primary" icon={<CalendarClock size={14} />} onClick={() => setSchedule(true)}>
              Auto-schedule
            </Button>
          </>
        }
      />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[15px] font-medium">
          {view === 'month'
            ? anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
            : `${from.toLocaleDateString()} – ${addDays(to, -1).toLocaleDateString()}`}
        </h2>
        <select
          className={`${inputClass} h-7`}
          aria-label="Platform"
          data-testid="calendar-platform"
          value={platform}
          onChange={(e) => setPlatform(e.target.value as typeof platform)}
        >
          <option value="all">Facebook and Instagram</option>
          <option value="facebook">Facebook</option>
          <option value="instagram">Instagram</option>
        </select>
        <select
          className={`${inputClass} h-7`}
          aria-label="Series"
          data-testid="calendar-series"
          value={series}
          onChange={(e) => setSeries(e.target.value)}
        >
          <option value="">Every series and video</option>
          {seriesNames.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-line bg-line">
        {WEEKDAYS.map((d) => (
          <div key={d} className="bg-panel px-2 py-1.5 text-[11px] uppercase tracking-wider text-faint">
            {d}
          </div>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = addDays(from, i)
          const key = day.toDateString()
          const chips = byDay.get(key) ?? []
          const outside = view === 'month' && day.getMonth() !== anchor.getMonth()
          const past = day < todayStart
          const open = view === 'week' || expanded.has(key)
          const limit = open ? chips.length : 4
          return (
            <div
              key={i}
              data-testid="calendar-day"
              data-past={past}
              className={`flex flex-col gap-1 bg-app p-1.5 ${view === 'week' ? 'min-h-[420px]' : 'min-h-[112px]'} ${outside ? 'opacity-45' : past ? 'opacity-55' : ''}`}
              onDragOver={(e) => {
                if (!past) e.preventDefault()
              }}
              onDrop={(e) => {
                const raw = e.dataTransfer.getData('application/x-reel-chip')
                if (raw) void move(JSON.parse(raw) as Chip, day)
              }}
            >
              <span
                className={`self-start rounded px-1 text-[12px] tabular-nums ${key === today ? 'bg-brand-gradient text-white' : 'text-muted'}`}
              >
                {day.getDate()}
              </span>
              {chips.slice(0, limit).map((c) => (
                <Entry key={c.key} chip={c} />
              ))}
              {chips.length > limit && (
                <button
                  type="button"
                  data-testid="calendar-more"
                  className="self-start text-[11px] text-accent-fg hover:underline"
                  onClick={() => setExpanded((s) => new Set(s).add(key))}
                >
                  +{chips.length - limit} more
                </button>
              )}
              {view === 'month' && expanded.has(key) && chips.length > 4 && (
                <button
                  type="button"
                  className="self-start text-[11px] text-faint hover:underline"
                  onClick={() =>
                    setExpanded((s) => {
                      const next = new Set(s)
                      next.delete(key)
                      return next
                    })
                  }
                >
                  Show less
                </button>
              )}
            </div>
          )
        })}
      </div>
      <p className="mt-2 text-[12px] text-faint">
        Drag a planned post to another day to move it; it keeps its time of day. One entry with both icons
        goes out on Facebook and Instagram together, and moves as one.
      </p>
      {schedule && <AutoScheduleDialog onClose={() => setSchedule(false)} />}
    </div>
  )
}

function Entry({ chip }: { chip: Chip }) {
  const open = usePublishStore((s) => s.openVideo)
  const states = chip.entries.map((e) => e.state)
  const live = states.every((s) => s === 'PUBLISHED')
  const failed = states.includes('FAILED')
  const late = chip.entries.some((e) => e.overdue)
  // Handed to Facebook (it schedules it natively), not just planned in Reel Studio.
  const sent = states.includes('SCHEDULED')
  const colour = colourOf(seriesOfLabel(chip.label))
  return (
    <button
      type="button"
      data-testid="calendar-entry"
      data-late={late || undefined}
      data-platforms={chip.entries.map((e) => e.platform).join(',')}
      draggable={chip.movable}
      onDragStart={(ev) => ev.dataTransfer.setData('application/x-reel-chip', JSON.stringify(chip))}
      onClick={() => open(chip.videoId)}
      title={`${chip.label ? `${chip.label} · ` : ''}${chip.filename}\n${chip.entries
        .map(
          (e) =>
            `${e.platform === 'facebook' ? 'Facebook' : 'Instagram'}: ${e.overdue ? overdueLabel(e.state).label : stateLabel(e.state)}`,
        )
        .join(' · ')}\n${new Date(chip.at).toLocaleString()}`}
      style={colour ? { borderLeft: `3px solid ${colour}` } : undefined}
      className={`flex items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-left text-[11px] ${
        live
          ? 'border-ok/30 bg-ok/10'
          : failed
            ? 'border-danger/30 bg-danger/10'
            : late
              ? 'border-warn/50 bg-warn/15'
              : sent
                ? 'border-info/40 bg-info/10'
                : 'border-line bg-raised'
      } ${chip.movable ? 'cursor-grab' : ''}`}
    >
      {chip.entries.map((e) => (
        <PlatformMark key={e.platform} platform={e.platform} size={11} />
      ))}
      <span className="tabular-nums text-muted">
        {new Date(chip.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="truncate">{chip.label ?? chip.filename}</span>
    </button>
  )
}
