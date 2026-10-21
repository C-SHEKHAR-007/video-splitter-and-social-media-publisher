import { useState } from 'react'
import type { ActivityItem } from '@shared/publishing'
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

/** Everything that happened: you, the background loop, exports and the import. */
export function ActivityScreen() {
  const { data, error } = usePublishQuery('activity', {})
  const [older, setOlder] = useState<ActivityItem[]>([])
  const [actor, setActor] = useState<ActivityItem['actor'] | ''>('')
  const [q, setQ] = useState('')
  const open = usePublishStore((s) => s.openVideo)
  const items = [...(data ?? []), ...older].filter(
    (a) => (!actor || a.actor === actor) && (!q || a.message.toLowerCase().includes(q.toLowerCase())),
  )
  const last = [...(data ?? []), ...older].at(-1)

  return (
    <div data-testid="publish-activity">
      <PageHeader title="Activity" sub="Everything that happened, newest first." />
      <div className="mb-3 flex gap-2">
        <input
          className={`${inputClass} w-64`}
          placeholder="Search…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search activity"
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
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Spinner />}
      {data && items.length === 0 && <Empty title="Nothing yet" />}
      <ol className="relative space-y-0 border-l border-line pl-4">
        {items.map((a) => (
          <li key={a.id} className="relative py-1.5">
            <span
              className={`absolute -left-[21px] top-3 h-2 w-2 rounded-full ${
                a.action === 'failed' ? 'bg-red-400' : a.action === 'published' ? 'bg-brand-teal' : 'bg-faint'
              }`}
            />
            <div className="flex items-baseline gap-2">
              <span className="w-36 shrink-0 text-[12px] text-faint">{when(a.at)}</span>
              <span className="w-24 shrink-0 text-[12px] text-muted">{ACTORS[a.actor]}</span>
              {a.platform === 'facebook' || a.platform === 'instagram' ? (
                <PlatformMark platform={a.platform} size={12} />
              ) : null}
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
      {last && (data?.length ?? 0) + older.length >= 200 && (
        <Button
          className="mt-3"
          onClick={() =>
            void act(pub('activity', { before: last.id })).then(
              (more) => more && setOlder((o) => [...o, ...more]),
            )
          }
        >
          Older
        </Button>
      )}
    </div>
  )
}
