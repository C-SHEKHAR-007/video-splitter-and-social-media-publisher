import { migrateProject } from '@/models/migrate'
import type { Project } from '@/models/project'
import { platform } from '@/platform'
import { askConfirm } from '@/store/confirmStore'
import { isDirty, useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { discardTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { saveToWorkspace, workspaceProjectDir, workspaceReady } from '../workspace'

interface AutosaveFile {
  format: 'reel-studio-autosave'
  autosavedAt: string
  filePath: string | null
  project: Project
}

const DEBOUNCE_MS = 2000
const MAX_WAIT_MS = 10_000
/** After a failed save. */
const RETRY_MS = 15_000
const fileName = (projectId: string) => `${projectId}.json`

function isEmpty(p: Project): boolean {
  return !p.source && p.layers.length === 0
}

/**
 * Workspace projects are saved straight into their folder (continuous save). A project without a folder yet
 * (nothing imported or saved) gets a crash-recovery copy in ~/.reel-studio/autosave instead.
 */
export async function writeAutosave(): Promise<void> {
  const project = useEditorStore.getState().project
  if (useDocumentStore.getState().projectDir) {
    if (isDirty()) await saveToWorkspace()
    return
  }
  if (isEmpty(project)) return
  if (!isDirty()) {
    await clearAutosave(project.id) // e.g. undone back to the saved state
    return
  }
  const file: AutosaveFile = {
    format: 'reel-studio-autosave',
    autosavedAt: new Date().toISOString(),
    filePath: useDocumentStore.getState().filePath,
    project,
  }
  const path = await platform.appFilePath('autosave', fileName(project.id))
  await platform.writeText(path, JSON.stringify(file))
}

export async function clearAutosave(projectId: string): Promise<void> {
  await platform.deleteAppFile('autosave', fileName(projectId)).catch(() => {})
}

let timer: ReturnType<typeof setTimeout> | null = null
/** When the oldest change still waiting to be saved was made. */
let waitingSince: number | null = null

function scheduleSave(delay: number): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flushAutosave(), delay)
}

/**
 * Saves now (autosave's turn, or the window is closing). Never rejects: a failure is shown until a save
 * works again, and tried again by itself.
 */
export async function flushAutosave(): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  waitingSince = null
  try {
    await writeAutosave()
    useDocumentStore.setState({ saveError: null })
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      '',
    )
    const first = useDocumentStore.getState().saveError === null
    useDocumentStore.setState({ saveError: why })
    if (first)
      useUiStore
        .getState()
        .notify(`Your changes are not being saved: ${why}. Reel Studio keeps trying.`, 'warn')
    if (!timer) scheduleSave(RETRY_MS)
  }
}

/**
 * Saves 2 s after the last change, and at least every 10 s while changes keep coming (PLAN §12 Phase 7,
 * revision 5). Returns an unsubscribe.
 */
export function startAutosave(): () => void {
  const unsubscribe = useEditorStore.subscribe((state, prev) => {
    if (state.project === prev.project) return
    waitingSince ??= Date.now()
    scheduleSave(Math.max(0, Math.min(DEBOUNCE_MS, waitingSince + MAX_WAIT_MS - Date.now())))
  })
  return () => {
    if (timer) clearTimeout(timer)
    timer = null
    waitingSince = null
    unsubscribe()
  }
}

/** On launch: offer to restore the newest autosave. Declining removes them all. */
export async function offerRestore(): Promise<boolean> {
  const entries = await platform.listDir('autosave').catch(() => [])
  if (!entries.length) return false
  const newest = entries[0]!
  let file: AutosaveFile
  try {
    file = JSON.parse(await platform.readText(newest.path)) as AutosaveFile
    if (file.format !== 'reel-studio-autosave') throw new Error('not an autosave')
    file.project = migrateProject(file.project)
  } catch {
    await platform.deleteAppFile('autosave', newest.name)
    return false
  }

  const when = new Date(file.autosavedAt).toLocaleString()
  const restore = await askConfirm({
    title: 'Restore unsaved work?',
    message: `“${file.project.name}” has changes from ${when} that were never saved.`,
    confirmLabel: 'Restore',
  })
  if (!restore) {
    await Promise.all(entries.map((e) => platform.deleteAppFile('autosave', e.name)))
    return false
  }
  discardTransaction()
  await workspaceReady()
  useEditorStore.getState().loadProject(file.project)
  // Restored work is unsaved by definition: remember where it belongs, but keep it dirty.
  useDocumentStore.setState({
    filePath: file.filePath,
    projectDir: file.filePath ? workspaceProjectDir(file.filePath) : null,
    savedProject: null,
  })
  await Promise.all(entries.slice(1).map((e) => platform.deleteAppFile('autosave', e.name)))
  return true
}
