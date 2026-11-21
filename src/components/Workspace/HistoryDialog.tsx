import { useEffect, useState } from 'react'
import { FolderOpen, History, RotateCcw, X } from 'lucide-react'
import type { ProjectHistory, RunSummary } from '@shared/workspace'
import { platform } from '@/platform'
import { retryRun } from '@/services/exportActions'
import { useDocumentStore } from '@/store/documentStore'
import { useExportStore } from '@/store/exportStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { formatWhen } from '@/utils/formatWhen'
import { RunStatusBadge } from './RunStatusBadge'
import { errorText, usePublishStore } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { ProjectPublishingLine } from '../Publish/ProjectPublishing'
import { PlatformMark } from '../Publish/ui'

/** The project's export runs (with Retry / Resume) and everything that happened to it. */
export function HistoryDialog() {
  const open = useWorkspaceStore((s) => s.historyOpen)
  const setOpen = useWorkspaceStore((s) => s.setHistoryOpen)
  const projectDir = useDocumentStore((s) => s.projectDir)
  const running = useExportStore((s) => s.queue.running)
  const [history, setHistory] = useState<ProjectHistory | null>(null)

  // Reload when opened and whenever an export starts or ends.
  useEffect(() => {
    if (!open || !projectDir) return
    let live = true
    void platform.projectHistory(projectDir).then((h) => live && setHistory(h))
    return () => {
      live = false
    }
  }, [open, projectDir, running])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open || !projectDir) return null
  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-scrim/60 p-8 backdrop-blur-sm"
      data-testid="history-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="History"
    >
      <div className="flex max-h-full w-full max-w-[720px] animate-dialog-in flex-col rounded-xl border border-line/80 bg-panel shadow-2xl shadow-shade/60">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <History size={16} />
          <h2 className="text-[15px] font-semibold">History</h2>
          <button
            type="button"
            className="ml-3 flex items-center gap-1.5 truncate font-mono text-[11px] text-faint hover:text-fg"
            title="Open the project folder"
            onClick={() => void platform.openFolder(projectDir)}
          >
            <FolderOpen size={12} /> {projectDir}
          </button>
          <button
            type="button"
            aria-label="Close history"
            className="ml-auto text-muted hover:text-fg"
            onClick={() => setOpen(false)}
          >
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="mb-3">
            <ProjectPublishingLine projectDir={projectDir} />
          </div>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Exports</h3>
          {history === null ? (
            <p className="text-muted">Loading…</p>
          ) : history.runs.length === 0 ? (
            <p className="mb-4 text-faint">Nothing exported yet.</p>
          ) : (
            <ul className="mb-5 space-y-1.5" data-testid="history-runs">
              {history.runs.map((run) => (
                <RunRow key={run.dir} run={run} busy={running} />
              ))}
            </ul>
          )}
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Activity</h3>
          <ul className="space-y-1" data-testid="history-events">
            {(history?.events ?? []).map((e, i) => (
              <li key={i} className="grid grid-cols-[150px_1fr] gap-2 text-[12px]" data-type={e.type}>
                <span className="text-faint">{formatWhen(e.at)}</span>
                <span className="flex items-start gap-1.5 break-words">
                  {e.type === 'published-instagram' ? (
                    <PlatformMark platform="instagram" size={12} />
                  ) : e.type.startsWith('publish') ? (
                    <PlatformMark platform="facebook" size={12} />
                  ) : null}
                  {e.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function RunRow({ run, busy }: { run: RunSummary; busy: boolean }) {
  const resumable = run.unfinished > 0 && run.status !== 'running'
  return (
    <li
      data-testid="history-run"
      data-status={run.status}
      className="flex items-center gap-3 rounded-md border border-line bg-app px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium">{run.dir.split('/').pop()}</span>
          <RunStatusBadge status={run.status} />
        </div>
        <p className="text-[12px] text-faint">
          {run.done} of {run.total} part{run.total === 1 ? '' : 's'}
          {run.unfinished ? ` · ${run.unfinished} not finished` : ''}
          {run.mode === 'copy' ? ' · fast split' : ''}
        </p>
      </div>
      <button
        type="button"
        aria-label="Open this export's folder"
        title="Open folder"
        className="h-7 rounded-md border border-line bg-raised px-2"
        onClick={() => void platform.openFolder(run.dir)}
      >
        <FolderOpen size={14} />
      </button>
      {run.done > 0 && <SendToPublishing run={run} />}
      {resumable && (
        <button
          type="button"
          data-testid="history-retry"
          disabled={busy}
          title="Re-run the unfinished parts exactly as they were exported (same frames, names and design)"
          className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2 text-[12px] disabled:opacity-40"
          onClick={() => {
            useWorkspaceStore.getState().setHistoryOpen(false)
            void retryRun(run.dir)
          }}
        >
          <RotateCcw size={13} />
          {run.status === 'interrupted' ? 'Resume' : 'Retry'} {run.unfinished}
        </button>
      )}
    </li>
  )
}

/** Sends a run's finished parts to publishing with the export drawer's "After export" settings. */
function SendToPublishing({ run }: { run: RunSummary }) {
  return (
    <button
      type="button"
      data-testid="history-send-to-publishing"
      title="Add this export's finished parts to the Publish queue (caption and schedule from “After export”)"
      className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2 text-[12px]"
      onClick={async () => {
        const notify = useUiStore.getState().notify
        try {
          const { registered } = await platform.publishing.registerRun(run.dir, {
            ...usePublishStore.getState().afterExport,
            enabled: true,
          })
          notify(`${registered} part(s) sent to publishing`)
        } catch (err) {
          notify(errorText(err), 'warn')
        }
      }}
    >
      <PlatformMark platform="facebook" size={11} /> Publish
    </button>
  )
}
