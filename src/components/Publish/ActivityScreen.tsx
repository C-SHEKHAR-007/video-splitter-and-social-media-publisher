import { useEffect, useState } from 'react'
import type { ActivityItem, PublishingParams } from '@shared/publishing'
import { pub, usePublishQuery, usePublishStore, act } from '@/store/publishStore'
import { Button } from '../ui/Button'
import { Empty, ErrorNote, PageHeader, PlatformMark, Spinner } from './ui'
import { inputClass, when } from './format'

const ACTORS: Record<ActivityItem['actor'], string> = {
  you: 'You',
  scheduler: 'Background',
  import: 'Import',
  export: 'Export',
}

type Filters = Omit<PublishingParams<'activity'>, 'before' | 'videoId'>

/** "2026-11-20" (a day picked in the window) → the start or end of that local day, as ISO. */
const dayBound = (day: string, end: boolean) =>
  new Date(`${day}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString()

/**
 * Everything that happened: you, the background loop, exports and the import. The filters search all
 * of it, not only what is loaded (PLAN rev 21).
 */
export function ActivityScreen() {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [actor, setActor] = useState<ActivityItem['actor'] | ''>('')
  const [platform, setPlatform] = useState<'facebook' | 'instagram' | ''>('')
  const [problems, setProblems] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  // Typing settles before the search runs.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])
  const filters: Filters = {
    ...(query ? { q: query } : {}),
    ...(actor ? { actor } : {}),
    ...(platform ? { platform } : {}),
    ...(problems ? { problems } : {}),
    ...(from ? { from: dayBound(from, false) } : {}),
    ...(to ? { to: dayBound(to, true) } : {}),
  }
  const key = JSON.stringify(filters)
  const { data, error } = usePublishQuery('activity', filters)
  // Older pages follow the first page they were loaded after: when it changes (new activity), they
  // start again rather than leave a gap.
  const anchor = `${key}|${data?.at(-1)?.id ?? ''}`
  const [older, setOlder] = useState<{ key: string; items: ActivityItem[] }>({ key: '', items: [] })
  const more = older.key === anchor ? older.items : []
  const open = usePublishStore((s) => s.openVideo)
  const items = [...(data ?? []), ...more]
  const last = items.at(-1)
  const filtered = Object.keys(filters).length > 0 || q.trim() !== ''
  const clear = () => {
    setQ('')
    setActor('')
    setPlatform('')
    setProblems(false)
    setFrom('')
    setTo('')
  }

  return (
    <div data-testid="publish-activity">
      <PageHeader title="Activity" sub="Everything that happened, newest first." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          className={`${inputClass} w-64`}
          placeholder="Search all activity…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search activity"
          data-testid="activity-search"
        />
        <select
          className={inputClass}
          value={actor}
          onChange={(e) => setActor(e.target.value as typeof actor)}
          aria-label="Who"
        >
          <option value="">Everyone</option>
          {Object.entries(ACTORS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={platform}
          onChange={(e) => setPlatform(e.target.value as typeof platform)}
          aria-label="Platform"
        >
          <option value="">Both platforms</option>
          <option value="facebook">Facebook</option>
          <option value="instagram">Instagram</option>
        </select>
        <label className="flex items-center gap-1.5 text-muted">
          <input
            type="checkbox"
            className="accent-accent"
            checked={problems}
            onChange={(e) => setProblems(e.target.checked)}
            data-testid="activity-problems"
          />
          Problems only
        </label>
        <label className="flex items-center gap-1.5 text-muted">
          From
          <input
            type="date"
            className={`${inputClass} h-8`}
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="From"
          />
        </label>
        <label className="flex items-center gap-1.5 text-muted">
          to
          <input
            type="date"
            className={`${inputClass} h-8`}
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            aria-label="To"
          />
        </label>
        {filtered && (
          <Button variant="ghost" onClick={clear}>
            Clear
          </Button>
        )}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && items.length === 0 && <Empty title={filtered ? 'Nothing matches' : 'Nothing yet'} />}
      <ol className="relative space-y-0 border-l border-line pl-4" data-testid="activity-list">
        {items.map((a) => (
          <li key={a.id} className="relative py-1.5" data-testid="activity-item">
            <span
              className={`absolute -left-[21px] top-3 h-2 w-2 rounded-full ${
                a.action === 'failed' ? 'bg-danger' : a.action === 'published' ? 'bg-brand-teal' : 'bg-faint'
              }`}
            />
            <div className="flex items-baseline gap-2">
              <span className="w-36 shrink-0 text-[12px] text-faint">{when(a.at)}</span>
              <span className="w-24 shrink-0 text-[12px] text-muted">{ACTORS[a.actor]}</span>
              {a.platform === 'facebook' || a.platform === 'instagram' ? (
                <PlatformMark platform={a.platform} size={12} />
              ) : null}
              {a.label && (
                <span className="shrink-0 rounded bg-fg/[0.06] px-1.5 text-[11.5px] text-fg">{a.label}</span>
              )}
              {a.videoId ? (
                <button
                  type="button"
                  className="min-w-0 text-left hover:underline"
                  onClick={() => open(a.videoId!)}
                >
                  {a.message}
                </button>
              ) : (
                <span className="min-w-0">{a.message}</span>
              )}
            </div>
          </li>
        ))}
      </ol>
      {last && items.length % 200 === 0 && (
        <Button
          className="mt-3"
          onClick={() =>
            void act(pub('activity', { ...filters, before: last.id })).then(
              (next) => next && setOlder({ key: anchor, items: [...more, ...next] }),
            )
          }
        >
          Older
        </Button>
      )}
    </div>
  )
}
