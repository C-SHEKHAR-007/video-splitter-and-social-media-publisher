import { useEffect, useRef, useState } from 'react'
import { Clapperboard, ListChecks, X } from 'lucide-react'
import type { JobDetail, JobEventView, JobView } from '@shared/publishing'
import { platform } from '@/platform'
import { useExportStore } from '@/store/exportStore'
import { errorText, pub, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { SidePanel } from './Modal'
import { Card, Empty, ErrorNote, JobBadge, PageHeader, Spinner } from './ui'
import { relative, when, resultRows } from './format'

const BY: Record<JobView['startedBy'], string> = {
  you: 'you',
  scheduler: 'background',
  export: 'export',
  import: 'import',
}

export function JobsScreen() {
  const jobs = usePublishStore((s) => s.jobs)
  const open = usePublishStore((s) => s.openJob)
  const queue = useExportStore((s) => s.queue)
  const exportRunning = queue.jobs.length > 0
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
      {jobs.length === 0 ? (
        <Empty icon={<ListChecks size={26} />} title="No publishing jobs yet" />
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
                    {j.error && <p className="truncate text-[12px] text-red-300">{j.error}</p>}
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
      <Clapperboard size={16} className="text-brand-azure" />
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
                      className={e.level === 'error' ? 'text-red-300' : e.level === 'warn' ? 'text-warn' : ''}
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
