import { useEffect, useRef, useState } from 'react'
import { Clapperboard, ListChecks, X } from 'lucide-react'
import {
  RERUNNABLE_JOBS,
  type JobDetail,
  type JobEventView,
  type JobFilter,
  type JobView,
} from '@shared/publishing'
import { platform } from '@/platform'
import { useExportStore } from '@/store/exportStore'
import { errorText, pub, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { SidePanel } from './Modal'
import { Card, Empty, ErrorNote, JobBadge, PageHeader, Spinner } from './ui'
import { relative, when, resultRows } from './format'

const BY: Record<JobView['startedBy'], string> = {
  you: 'you',
  scheduler: 'background',
  export: 'export',
  import: 'import',
}

const MATCH: Record<JobFilter, (j: JobView) => boolean> = {
  all: () => true,
  running: (j) => j.status === 'running' || j.status === 'queued',
  failed: (j) => j.status === 'failed' || j.status === 'interrupted',
  mine: (j) => j.startedBy === 'you',
  background: (j) => j.startedBy === 'scheduler',
}

export function JobsScreen() {
  const live = usePublishStore((s) => s.jobs)
  const open = usePublishStore((s) => s.openJob)
  const notify = useUiStore((s) => s.notify)
  const queue = useExportStore((s) => s.queue)
  const exportRunning = queue.jobs.length > 0
  const [filter, setFilter] = useState<JobFilter>('all')
  // Older pages, per filter (the live list holds the newest 100 of all jobs). They follow the live list's
  // oldest job they were loaded after: when new jobs push it out, they start again rather than leave a gap.
  const anchor = `${filter}|${live.at(-1)?.id ?? ''}`
  const [older, setOlder] = useState<{ anchor: string; jobs: JobView[]; done: boolean }>({
    anchor: '',
    jobs: [],
    done: false,
  })
  const pages = older.anchor === anchor ? older : { anchor, jobs: [], done: false }
  const seen = new Set<string>()
  const jobs = [...live.filter(MATCH[filter]), ...pages.jobs].filter((j) => !seen.has(j.id) && seen.add(j.id))
  const loadOlder = () => {
    const last = jobs.at(-1)
    void pub('listJobs', { filter, limit: 100, ...(last ? { before: last.createdAt } : {}) })
      .then((more) => setOlder({ anchor, jobs: [...pages.jobs, ...more], done: more.length < 100 }))
      .catch((err: unknown) => notify(errorText(err), 'warn'))
  }
  return (
    <div data-testid="publish-jobs">
      <PageHeader
        title="Jobs"
        sub="Export runs and publishing jobs, live and past. They keep running when you switch screens."
      />
      {exportRunning && (
        <Card title="Export" className="mb-4">
          <ExportSummary />
        </Card>
      )}
      <div className="mb-3 w-[440px] max-w-full">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'running', label: 'Running' },
            { value: 'failed', label: 'Failed' },
            { value: 'mine', label: 'Mine' },
            { value: 'background', label: 'Background' },
          ]}
        />
      </div>
      {jobs.length === 0 ? (
        <Empty
          icon={<ListChecks size={26} />}
          title={filter === 'all' ? 'No publishing jobs yet' : 'No jobs like that'}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line">
          <table className="w-full text-left">
            <thead className="bg-panel text-[11px] uppercase tracking-wider text-faint">
              <tr>
                <th className="px-3 py-2">Job</th>
                <th className="w-28 py-2">Status</th>
                <th className="w-48 py-2">Progress</th>
                <th className="w-28 py-2">Started by</th>
                <th className="w-40 py-2">When</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr
                  key={j.id}
                  className="cursor-pointer border-t border-line bg-app/40 hover:bg-raised/60"
                  onClick={() => open(j.id)}
                  data-testid="job-row"
                >
                  <td className="px-3 py-2">
                    <p className="font-medium">{j.title}</p>
                    {j.error && <p className="truncate text-[12px] text-danger">{j.error}</p>}
                  </td>
                  <td>
                    <JobBadge status={j.status} />
                  </td>
                  <td className="pr-3">
                    <Progress job={j} />
                  </td>
                  <td className="text-muted">{BY[j.startedBy]}</td>
                  <td className="text-[12px] text-muted" title={when(j.createdAt)}>
                    {relative(j.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* The live list holds the newest 100: older ones exist only when it is full. */}
      {!pages.done && (live.length >= 100 || pages.jobs.length > 0) && (
        <Button className="mt-3" data-testid="jobs-older" onClick={loadOlder}>
          Show older
        </Button>
      )}
      <p className="mt-3 text-[12px] text-faint">
        Finished jobs older than 30 days are cleared (the newest 200 stay).
      </p>
    </div>
  )
}

export function Progress({ job }: { job: JobView }) {
  const p = job.progress
  if (!p || !p.total)
    return <span className="text-[12px] text-faint">{job.status === 'succeeded' ? 'done' : ''}</span>
  const pct = Math.round((p.done / p.total) * 100)
  return (
    <div>
      <div className="h-1.5 overflow-hidden rounded-full bg-raised">
        <div className="bg-brand-gradient h-full rounded-full transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-0.5 truncate text-[11px] text-muted">
        {p.done}/{p.total}
        {p.phase ? ` · ${p.phase}` : ''}
        {p.current ? ` · ${p.current}` : ''}
      </p>
    </div>
  )
}

function ExportSummary() {
  const queue = useExportStore((s) => s.queue)
  const done = queue.jobs.filter((j) => j.status === 'done').length
  const rendering = queue.jobs.find((j) => j.status === 'rendering')
  return (
    <div className="flex items-center gap-3">
      <Clapperboard size={16} className="text-accent" />
      <span className="flex-1">
        {queue.running ? `Exporting ${rendering?.label ?? ''}` : 'Last export'} · {done}/{queue.jobs.length}{' '}
        parts
      </span>
      <Button onClick={() => useUiStore.getState().setExportOpen(true)}>Open export</Button>
    </div>
  )
}

/** One job: progress, live timeline, result; Cancel at a safe point. */
export function JobPanel() {
  const id = usePublishStore((s) => s.jobId)
  const close = () => usePublishStore.getState().openJob(null)
  if (!id) return null
  return (
    <SidePanel onClose={close} width={560} testId="job-panel">
      <JobDetailView key={id} id={id} onClose={close} />
    </SidePanel>
  )
}

function JobDetailView({ id, onClose }: { id: string; onClose: () => void }) {
  const live = usePublishStore((s) => s.jobs.find((j) => j.id === id))
  const [detail, setDetail] = useState<JobDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [extra, setExtra] = useState<JobEventView[]>([])
  const notify = useUiStore((s) => s.notify)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    pub('getJob', { id })
      .then(setDetail)
      .catch((err: unknown) => setError(errorText(err)))
    // Timeline lines as they happen.
    const off = platform.publishing.onEvent((e) => {
      if (e.type === 'job-event' && e.jobId === id) setExtra((x) => [...x, e.event])
    })
    return () => {
      off()
    }
  }, [id])
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [extra.length])

  const job = live ?? detail
  const events = [
    ...(detail?.events ?? []),
    ...extra.filter((e) => !detail?.events.some((d) => d.id === e.id)),
  ]
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <h2 className="truncate text-[15px] font-semibold">{job?.title ?? 'Job'}</h2>
        {job && <JobBadge status={job.status} />}
        <button
          type="button"
          aria-label="Close"
          className="ml-auto text-muted hover:text-fg"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        {!job && !error && <Spinner />}
        {job && (
          <>
            <Progress job={job} />
            {job.error && <ErrorNote>{job.error}</ErrorNote>}
            {job.result !== null && job.result !== undefined && (
              <Card title="Result">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                  {resultRows(job.result).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted">{k}</dt>
                      <dd className="truncate" title={v}>
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}
            <Card title="Timeline">
              {events.length === 0 ? (
                <p className="text-muted">Nothing yet.</p>
              ) : (
                <ul className="space-y-1 font-mono text-[11.5px]" data-testid="job-timeline">
                  {events.map((e) => (
                    <li
                      key={e.id}
                      className={e.level === 'error' ? 'text-danger' : e.level === 'warn' ? 'text-warn' : ''}
                    >
                      <span className="text-faint">{new Date(e.at).toLocaleTimeString()}</span> {e.message}
                    </li>
                  ))}
                </ul>
              )}
              <div ref={bottom} />
            </Card>
          </>
        )}
      </div>
      {job &&
        job.status !== 'running' &&
        job.status !== 'queued' &&
        (RERUNNABLE_JOBS as readonly string[]).includes(job.kind) && (
          <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3">
            <span className="text-[12px] text-muted">
              It only checks or copies, so it is safe to run again.
            </span>
            <Button
              className="ml-auto"
              data-testid="job-rerun"
              onClick={() =>
                void pub('rerunJob', { id })
                  .then((r) => usePublishStore.getState().openJob(r.jobId))
                  .catch((err: unknown) => notify(errorText(err), 'warn'))
              }
            >
              Run again
            </Button>
          </footer>
        )}
      {job && (job.status === 'running' || job.status === 'queued') && (
        <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3">
          <span className="text-[12px] text-muted">
            Cancel stops at a safe point; an upload in flight is finished or checked later.
          </span>
          <Button
            className="ml-auto"
            onClick={() =>
              void pub('cancelJob', { id })
                .then((r) => notify(r.cancelled ? 'Stopping…' : 'It already finished'))
                .catch((err: unknown) => notify(errorText(err), 'warn'))
            }
          >
            Cancel
          </Button>
        </footer>
      )}
    </>
  )
}
