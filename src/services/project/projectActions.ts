import { ProjectFormatError } from '@/models/migrate'
import { createEmptyProject, type Project } from '@/models/project'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { isDirty, useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { discardTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { VIDEO_FILTERS } from '../importVideo'
import { clearAutosave } from './autosave'
import { defaultProjectName, parseProjectFile, PROJECT_FILTERS, serializeProject } from './projectFile'

function message(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Asks before throwing away unsaved work. Returns true when it's OK to continue. */
export async function confirmDiscard(): Promise<boolean> {
  if (!isDirty()) return true
  return askConfirm({
    title: 'Discard unsaved changes?',
    message: `“${useEditorStore.getState().project.name}” has changes that haven't been saved.`,
    confirmLabel: 'Discard',
    tone: 'danger',
  })
}

export async function newProject(): Promise<void> {
  if (!(await confirmDiscard())) return
  await clearAutosave(useEditorStore.getState().project.id)
  const project = createEmptyProject()
  discardTransaction()
  useEditorStore.getState().loadProject(project)
  useDocumentStore.getState().markNew(project)
  useUiStore.getState().select({ kind: 'none' })
}

async function writeProject(path: string, project: Project): Promise<void> {
  await platform.writeText(path, serializeProject(project))
  useDocumentStore.getState().markSaved(path, project)
  await platform.addRecentProject(path)
  await clearAutosave(project.id)
}

/** Saves to the current file, or asks where (Save As) the first time. */
export async function saveProject(opts: { saveAs?: boolean } = {}): Promise<boolean> {
  const project = useEditorStore.getState().project
  let path = opts.saveAs ? null : useDocumentStore.getState().filePath
  try {
    if (!path) {
      path = await platform.saveFile({
        title: 'Save project',
        defaultName: defaultProjectName(project),
        filters: PROJECT_FILTERS,
      })
      if (!path) return false
      if (!/\.(reelproj|json)$/i.test(path)) path = `${path}.reelproj`
    }
    await writeProject(path, project)
    useUiStore.getState().notify(`Saved ${path.split('/').pop()}`)
    return true
  } catch (err) {
    useUiStore.getState().notify(`Could not save: ${message(err)}`, 'warn')
    return false
  }
}

/** Opens a project file (from the dialog, or a known path such as a recent one). */
export async function openProject(knownPath?: string): Promise<void> {
  if (!(await confirmDiscard())) return
  const path = knownPath ?? (await platform.openFile({ title: 'Open project', filters: PROJECT_FILTERS }))
  if (!path) return
  try {
    const project = parseProjectFile(await platform.readText(path))
    await clearAutosave(useEditorStore.getState().project.id)
    discardTransaction()
    useEditorStore.getState().loadProject(project)
    useDocumentStore.getState().markSaved(path, project)
    useUiStore.getState().select({ kind: 'none' })
    await platform.addRecentProject(path)
    await checkSource()
  } catch (err) {
    const why = err instanceof ProjectFormatError ? err.message : message(err)
    useUiStore.getState().notify(`Could not open the project: ${why}`, 'warn')
  }
}

/** After loading: make sure the source video is still there; offer to locate it if not (PLAN §12 Phase 7). */
export async function checkSource(): Promise<void> {
  const source = useEditorStore.getState().project.source
  if (!source) return
  try {
    const info = await platform.probe(source.path)
    if (
      info.frameCount !== source.frameCount ||
      info.fps.num * source.fps.den !== source.fps.num * info.fps.den
    ) {
      useEditorStore.getState().relinkSource({ ...info, path: source.path })
      // Part of loading: undo must not bring the stale video back.
      useEditorStore.temporal.getState().clear()
      useUiStore
        .getState()
        .notify('The video changed since the project was saved; splits past its end were removed.', 'warn')
    }
    return
  } catch {
    /* missing or unreadable: offer to relink */
  }
  const ok = await askConfirm({
    title: 'Video not found',
    message: `This project's video is missing:\n${source.path}\n\nLocate the file to continue editing.`,
    confirmLabel: 'Locate video…',
  })
  if (!ok) return
  const path = await platform.openFile({ title: 'Locate the video', filters: VIDEO_FILTERS })
  if (!path) return
  try {
    const info = await platform.probe(path)
    const changed =
      Math.abs(info.duration - source.duration) > 0.05 ||
      info.fps.num * source.fps.den !== source.fps.num * info.fps.den
    useEditorStore.getState().relinkSource({ ...info, path })
    useEditorStore.temporal.getState().clear()
    if (changed) {
      useUiStore
        .getState()
        .notify('This video differs from the original (length or frame rate); check your splits.', 'warn')
    }
  } catch (err) {
    useUiStore.getState().notify(`Could not use that video: ${message(err)}`, 'warn')
  }
}
