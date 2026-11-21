import { useMemo, useState } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight } from 'lucide-react'
import type { CalendarEntry } from '@shared/publishing'
import { errorText, pub, usePublishQuery, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { AutoScheduleDialog } from './dialogs'
import { ErrorNote, PageHeader, PlatformMark, Spinner } from './ui'
import { stateLabel } from './format'

const DAY = 86_400_000
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** At least ten minutes ahead (Meta's minimum lead time). */
function inFuture(at: Date): boolean {
  return at.getTime() >= Date.now() + 10 * 60_000
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
function startOfWeek(d: Date): Date {
  const s = startOfDay(d)
  return new Date(s.getTime() - ((s.getDay() + 6) % 7) * DAY)
}

/** Month and week views of both platforms; drag a post to another day to move it (keeps its time). */
export function CalendarScreen() {
  const [view, setView] = useState<'month' | 'week'>('month')
  const [anchor, setAnchor] = useState(() => new Date())
  const [schedule, setSchedule] = useState(false)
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
  const to = new Date(from.getTime() + days * DAY)
  const { data, error } = usePublishQuery('calendar', { from: from.toISOString(), to: to.toISOString() })

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>()
    for (const e of data ?? []) {
      const key = startOfDay(new Date(e.at)).toDateString()
      map.set(key, [...(map.get(key) ?? []), e])
    }
    return map
  }, [data])

  const move = async (e: CalendarEntry, day: Date) => {
    const old = new Date(e.at)
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes())
    if (!inFuture(at)) {
      notify('Pick a day in the future', 'warn')
      return
    }
    try {
      const v = await pub('getVideo', { id: e.videoId })
      if (!v) return
      await pub('updateVideo', {
        id: v.id,
        version: v.version,
        patch:
          e.platform === 'facebook'
            ? { action: 'SCHEDULE', scheduledAt: at.toISOString() }
            : { instagram: { action: 'SCHEDULE', scheduledAt: at.toISOString() } },
      })
      notify(`Moved to ${at.toLocaleString()}`)
    } catch (err) {
      notify(errorText(err), 'warn')
    }
  }

  const step = (n: number) =>
    setAnchor((a) =>
      view === 'week' ? new Date(a.getTime() + n * 7 * DAY) : new Date(a.getFullYear(), a.getMonth() + n, 1),
    )
  const today = startOfDay(new Date()).toDateString()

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
      <h2 className="mb-2 text-[15px] font-medium">
        {view === 'month'
          ? anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
          : `${from.toLocaleDateString()} – ${new Date(to.getTime() - DAY).toLocaleDateString()}`}
      </h2>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-line bg-line">
        {WEEKDAYS.map((d) => (
          <div key={d} className="bg-panel px-2 py-1.5 text-[11px] uppercase tracking-wider text-faint">
            {d}
          </div>
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = new Date(from.getTime() + i * DAY)
          const entries = byDay.get(day.toDateString()) ?? []
          const outside = view === 'month' && day.getMonth() !== anchor.getMonth()
          return (
            <div
              key={i}
              data-testid="calendar-day"
              className={`flex flex-col gap-1 bg-app p-1.5 ${view === 'week' ? 'min-h-[420px]' : 'min-h-[112px]'} ${outside ? 'opacity-45' : ''}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const raw = e.dataTransfer.getData('application/x-reel-post')
                if (raw) void move(JSON.parse(raw) as CalendarEntry, day)
              }}
            >
              <span
                className={`self-start rounded px-1 text-[12px] tabular-nums ${day.toDateString() === today ? 'bg-brand-gradient text-white' : 'text-muted'}`}
              >
                {day.getDate()}
              </span>
              {entries.slice(0, view === 'week' ? 40 : 4).map((e) => (
                <Entry key={`${e.platform}-${e.videoId}`} e={e} />
              ))}
              {view === 'month' && entries.length > 4 && (
                <span className="text-[11px] text-faint">+{entries.length - 4} more</span>
              )}
            </div>
          )
        })}
      </div>
      <p className="mt-2 text-[12px] text-faint">
        Drag a planned post to another day to move it; it keeps its time of day.
      </p>
      {schedule && <AutoScheduleDialog onClose={() => setSchedule(false)} />}
    </div>
  )
}

function Entry({ e }: { e: CalendarEntry }) {
  const open = usePublishStore((s) => s.openVideo)
  const live = e.state === 'PUBLISHED'
  return (
    <button
      type="button"
      draggable={e.movable}
      onDragStart={(ev) => ev.dataTransfer.setData('application/x-reel-post', JSON.stringify(e))}
      onClick={() => open(e.videoId)}
      title={`${e.filename} · ${stateLabel(e.state)} · ${new Date(e.at).toLocaleString()}`}
      className={`flex items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-left text-[11px] ${
        live
          ? 'border-brand-teal/30 bg-brand-teal/10'
          : e.state === 'FAILED'
            ? 'border-red-500/30 bg-red-500/10'
            : 'border-line bg-raised'
      } ${e.movable ? 'cursor-grab' : ''}`}
    >
      <PlatformMark platform={e.platform} size={11} />
      <span className="tabular-nums text-muted">
        {new Date(e.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="truncate">{e.filename}</span>
    </button>
  )
}
