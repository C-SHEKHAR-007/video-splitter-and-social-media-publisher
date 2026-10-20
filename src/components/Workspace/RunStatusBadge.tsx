import type { RunStatus } from '@shared/workspace'

const STYLE: Record<RunStatus, string> = {
  done: 'bg-emerald-500/15 text-emerald-400',
  running: 'bg-accent/15 text-accent',
  failed: 'bg-red-500/15 text-red-400',
  cancelled: 'bg-raised text-muted',
  interrupted: 'bg-amber-500/15 text-warn',
}

const LABEL: Record<RunStatus, string> = {
  done: 'done',
  running: 'running',
  failed: 'failed',
  cancelled: 'cancelled',
  interrupted: 'interrupted',
}

export function RunStatusBadge({ status }: { status: RunStatus }) {
  return (
    <span
      data-testid="run-status"
      data-status={status}
      className={`rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${STYLE[status]}`}
    >
      {LABEL[status]}
    </span>
  )
}
