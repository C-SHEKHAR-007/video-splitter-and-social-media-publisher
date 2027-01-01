import { ProjectFormatError } from '@/models/migrate'
import { createEmptyProject } from '@/models/project'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { isDirty, useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { usePublishStore } from '@/store/publishStore'
import { discardTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { importVideo, VIDEO_FILTERS } from '../importVideo'
import {
  copyVideoIn,
  ensureProjectDir,
  saveToWorkspace,
  workspaceProjectDir,
  workspaceReady,
} from '../workspace'
import { clearAutosave } from './autosave'
import { IMPORT_BUSY, importBusy, sameProject, whileImporting } from './sameProject'
import { defaultProjectName, parseProjectFile, PROJECT_FILTERS, serializeProject } from './projectFile'

function message(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** True (and says so) while a video is being added: another project can't take this one's place yet. */
function mustWaitForImport(): boolean {
  if (!importBusy()) return false
  useUiStore.getState().notify(IMPORT_BUSY, 'warn')
  return true
}

/** Asks before throwing away unsaved work (workspace projects are just saved). True when it's OK to continue. */
export async function confirmDiscard(): Promise<boolean> {
  if (!isDirty()) return true
  if (useDocumentStore.getState().projectDir) {
    try {
      await saveToWorkspace()
      return true
    } catch {
      /* fall through and ask */
    }
  }
  return askConfirm({
    title: 'Discard unsaved changes?',
    message: `“${useEditorStore.getState().project.name}” has changes that haven't been saved.`,
    confirmLabel: 'Discard',
    tone: 'danger',
  })
}

export async function newProject(): Promise<void> {
  if (mustWaitForImport()) return
  if (!(await confirmDiscard())) return
  await clearAutosave(useEditorStore.getState().project.id)
  const project = createEmptyProject()
  discardTransaction()
  useEditorStore.getState().loadProject(project)
  useDocumentStore.getState().markNew(project)
  useUiStore.getState().select({ kind: 'none' })
  useUiStore.getState().setBlankCanvas(false) // back to the home screen
}

/**
 * Home's "Start from a video": always a new project. Importing into the open one would replace its
 * video and clear its splits. The file is picked first, so cancelling changes nothing.
 * Returns an error message, or null.
 */
export async function startFromVideo(): Promise<string | null> {
  if (importBusy()) return IMPORT_BUSY
  const path = await platform.openFile({ title: 'Import video', filters: VIDEO_FILTERS })
  if (!path) return null
  if (useDocumentStore.getState().projectDir || useEditorStore.getState().project.source) {
    const before = useEditorStore.getState().project.id
    await newProject()
    if (useEditorStore.getState().project.id === before) return null // they kept their changes
  }
  return importVideo(path)
}

/**
 * Saves into the project's workspace folder (creating it the first time). Projects are also saved
 * continuously, so this mostly confirms. `saveAs` writes a copy of the project file elsewhere instead.
 */
export async function saveProject(opts: { saveAs?: boolean } = {}): Promise<boolean> {
  const project = useEditorStore.getState().project
  try {
    if (opts.saveAs) {
      let path = await platform.saveFile({
        title: 'Save a copy of the project',
        defaultName: defaultProjectName(project),
        filters: PROJECT_FILTERS,
      })
      if (!path) return false
      if (!/\.(reelproj|json)$/i.test(path)) path = `${path}.reelproj`
      await platform.writeText(path, serializeProject(project))
      useUiStore.getState().notify(`Saved a copy as ${path.split('/').pop()}`)
      return true
    }
    await ensureProjectDir()
    await saveToWorkspace()
    await clearAutosave(project.id)
    const path = useDocumentStore.getState().filePath!
    await platform.addRecentProject(path)
    useUiStore.getState().notify(`Saved in the workspace: ${path.split('/').slice(-2, -1)[0]}`)
    return true
  } catch (err) {
    useUiStore.getState().notify(`Could not save: ${message(err)}`, 'warn')
    return false
  }
}

/** Opens a project file (from the dialog, or a known path such as a recent one). */
export async function openProject(knownPath?: string): Promise<void> {
  if (mustWaitForImport()) return
  if (!(await confirmDiscard())) return
  const path = knownPath ?? (await platform.openFile({ title: 'Open project', filters: PROJECT_FILTERS }))
  if (!path) return
  try {
    const project = parseProjectFile(await platform.readText(path))
    await workspaceReady()
    // An import may have started while the file was picked and read.
    if (mustWaitForImport()) return
    void clearAutosave(useEditorStore.getState().project.id)
    discardTransaction()
    useEditorStore.getState().loadProject(project)
    useUiStore.getState().select({ kind: 'none' })
    usePublishStore.getState().setMode('studio')
    // Straight after loading, with no wait between: a save in the gap would write this project into the
    // previous one's file.
    const projectDir = workspaceProjectDir(path)
    if (projectDir) {
      useDocumentStore.getState().markSaved(path, project, projectDir)
      await platform.addRecentProject(path)
      await checkSource()
      await reportUnfinishedExport(projectDir)
    } else {
      await whileImporting(() => bringIntoWorkspace(path))
    }
  } catch (err) {
    const why = err instanceof ProjectFormatError ? err.message : message(err)
    useUiStore.getState().notify(`Could not open the project: ${why}`, 'warn')
  }
}

/**
 * A project file from outside the workspace (older versions saved anywhere): it gets its own project folder
 * and a copy of its video, like a fresh import. The original file and video are left as they are.
 */
async function bringIntoWorkspace(originalPath: string): Promise<void> {
  useDocumentStore.getState().markNew(useEditorStore.getState().project)
  const stillOpen = sameProject()
  await ensureProjectDir(originalPath)
  const source = useEditorStore.getState().project.source
  if (source) {
    const reachable = await platform.probe(source.path).then(
      () => true,
      () => false,
    )
    if (reachable) {
      const copy = await copyVideoIn(useDocumentStore.getState().projectDir!, source.path)
      const info = copy ? await platform.probe(copy) : null
      if (!stillOpen()) return
      if (copy && info) relinkTo(info, copy)
    } else {
      await checkSource()
    }
  }
  await saveToWorkspace()
  await platform.addRecentProject(useDocumentStore.getState().filePath!)
  useUiStore.getState().notify(`Brought “${useEditorStore.getState().project.name}” into the workspace`)
}

function relinkTo(info: Awaited<ReturnType<typeof platform.probe>>, path: string): void {
  useEditorStore.getState().relinkSource({ ...info, path })
  // Part of loading: undo must not bring the old video back.
  useEditorStore.temporal.getState().clear()
}

/** Tells the user when the project's last export didn't finish (quit, crash, failure): History resumes it. */
async function reportUnfinishedExport(projectDir: string): Promise<void> {
  const last = (await platform.projectHistory(projectDir).catch(() => null))?.runs[0]
  if (!last || last.status === 'done' || last.status === 'running' || last.unfinished === 0) return
  useUiStore
    .getState()
    .notify(
      `The last export ${last.status === 'interrupted' ? 'was interrupted' : 'did not finish'}: ` +
        `${last.unfinished} part(s) left. Open History to resume.`,
      'warn',
    )
}

/** After loading: make sure the source video is still there; offer to locate it if not (PLAN §12 Phase 7). */
export async function checkSource(): Promise<void> {
  const source = useEditorStore.getState().project.source
  if (!source) return
  const stillOpen = sameProject()
  try {
    const info = await platform.probe(source.path)
    if (!stillOpen()) return
    if (
      info.frameCount !== source.frameCount ||
      info.isVfr !== source.isVfr ||
      info.fps.num * source.fps.den !== source.fps.num * info.fps.den
    ) {
      const before = useEditorStore.getState().project.splits.length
      relinkTo(info, source.path)
      // The file changed, or it is now read more exactly (its full length, or without trimmed-off frames).
      const removed = before - useEditorStore.getState().project.splits.length
      const seconds = (v: typeof info) => (v.frameCount * v.fps.den) / v.fps.num
      const moved = Math.abs(seconds(info) - seconds(source)) > 1
      if (removed || moved)
        useUiStore
          .getState()
          .notify(
            removed
              ? 'The video is shorter than when the project was saved; splits past its end were removed.'
              : 'The video’s length was updated since the project was saved. Check your last part.',
            'warn',
          )
    }
    return
  } catch {
    /* missing or unreadable: offer to relink */
  }
  if (!stillOpen()) return
  const ok = await askConfirm({
    title: 'Video not found',
    message: `This project's video is missing:\n${source.path}\n\nLocate the file to continue editing.`,
    confirmLabel: 'Locate video…',
  })
  if (!ok) return
  const path = await platform.openFile({ title: 'Locate the video', filters: VIDEO_FILTERS })
  // The question and the file dialog can stay open a while: only ever relink the project they were about.
  if (!path || !stillOpen()) return
  try {
    const found = await whileImporting(async () => {
      await platform.probe(path)
      // The located video is copied into the project like any import.
      const copy = await copyVideoIn(await ensureProjectDir(), path)
      return copy ? { copy, info: await platform.probe(copy) } : null
    })
    if (!found || !stillOpen()) return
    const { copy, info } = found
    const changed =
      Math.abs(info.duration - source.duration) > 0.05 ||
      info.fps.num * source.fps.den !== source.fps.num * info.fps.den
    relinkTo(info, copy)
    await saveToWorkspace()
    if (changed) {
      useUiStore
        .getState()
        .notify('This video differs from the original (length or frame rate); check your splits.', 'warn')
    }
  } catch (err) {
    useUiStore.getState().notify(`Could not use that video: ${message(err)}`, 'warn')
  }
}
