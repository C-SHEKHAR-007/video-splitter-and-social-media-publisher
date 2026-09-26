import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { useUiStore } from '@/store/uiStore'
import { buildBatch, planJobs, submit, type PlannedJob } from './exportService'
import { partIndexAt } from './parts'
import { writeAutosave } from './project/autosave'

/** Uses the project's output folder, or asks for one and remembers it. */
export async function ensureOutputDir(forcePick = false): Promise<string | null> {
  const current = useEditorStore.getState().project.export.outputDir
  if (current && !forcePick) return current
  const dir = await platform.pickFolder({ title: 'Choose the export folder' })
  if (dir) useEditorStore.getState().setExportSettings({ outputDir: dir })
  return dir
}

/** Checks for files that would be replaced; asks before overwriting. Returns null if the user cancels. */
export async function confirmOverwrite(outputDir: string, jobs: PlannedJob[]): Promise<boolean | null> {
  const existing = await platform.existingOutputs(
    outputDir,
    jobs.map((j) => j.fileName),
  )
  if (!existing.length) return false
  const list =
    existing.slice(0, 6).join('\n') + (existing.length > 6 ? `\n…and ${existing.length - 6} more` : '')
  const ok = await askConfirm({
    title: `Replace ${existing.length} existing file${existing.length === 1 ? '' : 's'}?`,
    message: `These already exist in the export folder:\n${list}`,
    confirmLabel: 'Replace',
    tone: 'danger',
  })
  return ok ? true : null
}

/** Rasterize → submit. Reports errors through the export store and a toast. */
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
  const outputDir = await ensureOutputDir()
  if (!outputDir) return
  const overwrite = await confirmOverwrite(outputDir, jobs)
  if (overwrite === null) return

  exportStore.setError(null)
  await writeAutosave().catch(() => {})
  try {
    exportStore.setPreparing(`Preparing frames… 0/${jobs.length}`)
    const project = useEditorStore.getState().project
    const { batch } = await buildBatch(project, jobs, {
      outputDir,
      overwrite,
      onProgress: (done, total) => exportStore.setPreparing(`Preparing frames… ${done}/${total}`),
    })
    await submit(batch)
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        : String(err)
    exportStore.setError(message)
    notify(message, 'warn')
  } finally {
    exportStore.setPreparing(null)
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
