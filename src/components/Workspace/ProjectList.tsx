import { useEffect, useState } from 'react'
import { Film, FolderOpen } from 'lucide-react'
import type { WorkspaceProject } from '@shared/workspace'
import { platform } from '@/platform'
import { openProject } from '@/services/project/projectActions'
import { loadWorkspaceInfo } from '@/services/workspace'
import { useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { errorText, resyncPublishing } from '@/store/publishStore'
import { useUiStore } from '@/store/uiStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { formatWhen } from '@/utils/formatWhen'
import { ProjectPublishingLine } from '../Publish/ProjectPublishing'
import { RunStatusBadge } from './RunStatusBadge'

/** The workspace's projects (welcome screen), and where the workspace is. */
export function ProjectList() {
  const root = useWorkspaceStore((s) => s.root)
  const [projects, setProjects] = useState<WorkspaceProject[] | null>(null)

  useEffect(() => {
    if (!root) return
    let live = true
    void platform.workspaceProjects().then((list) => live && setProjects(list))
    return () => {
      live = false
    }
  }, [root])

  const change = async () => {
    const info = await platform.chooseWorkspace().catch((err: unknown) => {
      useUiStore.getState().notify(errorText(err), 'warn')
      return null
    })
    if (!info) return
    // The open project (if any) belongs to the old workspace; start fresh in the new one.
    if (useDocumentStore.getState().projectDir)
      useDocumentStore.getState().markNew(useEditorStore.getState().project)
    await loadWorkspaceInfo()
    resyncPublishing() // publishing data lives in the workspace: it moved too
  }

  return (
    <div className="w-full" data-testid="project-list">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted/80">Projects</h2>
        <span
          className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-faint"
          title={root ?? ''}
        >
          {root}
        </span>
        <button
          type="button"
          className="text-[11px] text-muted underline hover:text-fg"
          onClick={() => void change()}
          data-testid="workspace-change"
        >
          Change…
        </button>
        {root && (
          <button
            type="button"
            aria-label="Open the workspace folder"
            title="Open the workspace folder"
            className="text-muted hover:text-fg"
            onClick={() => void platform.openFolder(root).catch(() => {})}
          >
            <FolderOpen size={13} />
          </button>
        )}
      </div>
      {projects === null ? null : projects.length === 0 ? (
        <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-faint">
          Your projects will appear here. Each one is a folder with a copy of its video and all its exports.
        </p>
      ) : (
        <ul className="grid max-h-[360px] grid-cols-2 gap-2 overflow-y-auto">
          {projects.map((p) => (
            <li key={p.dir}>
              <button
                type="button"
                data-testid="project-item"
                data-name={p.name}
                title={p.dir}
                className="glass flex w-full items-center gap-3 rounded-lg border border-line/80 px-3 py-2.5 text-left transition-all hover:border-accent/40 hover:shadow-lg hover:shadow-shade/30"
                onClick={() => void openProject(p.projectPath)}
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                  <Film size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block truncate text-[11px] text-faint">
                    {p.sourceName ?? 'No video yet'} · {formatWhen(p.modifiedMs)}
                    {p.runs ? ` · ${p.runs} export${p.runs === 1 ? '' : 's'}` : ''}
                  </span>
                  {p.runs > 0 && <ProjectPublishingLine projectDir={p.dir} />}
                </span>
                {p.lastRun && p.lastRun.status !== 'done' && <RunStatusBadge status={p.lastRun.status} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
