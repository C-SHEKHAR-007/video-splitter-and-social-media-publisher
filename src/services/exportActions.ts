import { platform } from '@/platform'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { usePublishStore } from '@/store/publishStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'
import { buildBatch, planJobs, submit, type PlannedJob } from './exportService'
import { partIndexAt } from './parts'
import { ensureProjectDir, saveToWorkspace } from './workspace'

function errorText(err: unknown): string {
  return err instanceof Error
    ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(err)
}

/**
 * Rasterize → submit (revision 5). Parts always go to a new dated folder in the project's exports/, so an
 * export never overwrites an earlier one. Reports errors through the export store and a toast.
 */
export async function runExport(jobs: PlannedJob[]): Promise<void> {
  const exportStore = useExportStore.getState()
  const notify = useUiStore.getState().notify
  if (!jobs.length) {
    notify('Nothing to export: every selected part is excluded', 'warn')
    return
  }
  if (exportStore.queue.running) {
    notify('An export is already running', 'warn')
    return
  }
  exportStore.setError(null)
  try {
    const projectDir = await ensureProjectDir()
    await saveToWorkspace()
    exportStore.setPreparing(`Preparing frames… 0/${jobs.length}`)
    const project = useEditorStore.getState().project
    const { batch } = await buildBatch(project, jobs, {
      projectDir,
      onProgress: (done, total) => exportStore.setPreparing(`Preparing frames… ${done}/${total}`),
    })
    // "After export": each finished part goes to publishing (recorded in the run, so a Retry keeps it).
    const afterExport = usePublishStore.getState().afterExport
    await submit(afterExport.enabled ? { ...batch, afterExport } : batch)
  } catch (err) {
    const message = errorText(err)
    exportStore.setError(message)
    notify(message, 'warn')
  } finally {
    exportStore.setPreparing(null)
  }
}

/** Re-runs a run's unfinished parts exactly as first asked (frames, names, design). */
export async function retryRun(runDir: string): Promise<void> {
  const exportStore = useExportStore.getState()
  if (exportStore.queue.running) {
    useUiStore.getState().notify('An export is already running', 'warn')
    return
  }
  exportStore.setError(null)
  try {
    await platform.retryRun(runDir)
    useUiStore.getState().setExportOpen(true)
  } catch (err) {
    exportStore.setError(errorText(err))
    useUiStore.getState().notify(errorText(err), 'warn')
  }
}

/** Phase 5: export the part under the playhead. */
export async function exportCurrentPart(): Promise<void> {
  const project = useEditorStore.getState().project
  if (!project.source) return
  const index = partIndexAt(project.splits, usePlaybackStore.getState().currentFrame)
  const jobs = planJobs(project, [index])
  if (!jobs.length) {
    useUiStore.getState().notify('This part is excluded from export', 'warn')
    return
  }
  await runExport(jobs)
}
