import { PROJECT_FILE } from '@shared/workspace'
import { platform } from '@/platform'
import { useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { serializeProject } from './project/projectFile'

const baseName = (path: string) => path.split(/[/\\]/).pop() ?? path
const dirName = (path: string) => path.slice(0, path.length - baseName(path).length - 1)

export async function loadWorkspaceInfo(): Promise<void> {
  const info = await platform.workspaceInfo()
  useWorkspaceStore.setState({ root: info.root, defaultRoot: info.defaultRoot })
}

/** Waits for the workspace location (needed to tell workspace project files from others). */
export async function workspaceReady(): Promise<void> {
  if (!useWorkspaceStore.getState().root) await loadWorkspaceInfo()
}

/** The project folder of a workspace project file, or null for a file elsewhere. */
export function workspaceProjectDir(filePath: string): string | null {
  const root = useWorkspaceStore.getState().root
  if (!root || baseName(filePath) !== PROJECT_FILE) return null
  const dir = dirName(filePath)
  return dirName(dir) === `${root}/projects` ? dir : null
}

/** The current project's folder, creating it (named after the project) the first time. */
export async function ensureProjectDir(importedFrom?: string): Promise<string> {
  const doc = useDocumentStore.getState()
  if (doc.projectDir) return doc.projectDir
  const { dir, projectPath } = await platform.createWorkspaceProject(
    useEditorStore.getState().project.name,
    importedFrom,
  )
  useDocumentStore.setState({ filePath: projectPath, projectDir: dir })
  return dir
}

/**
 * Copies a video into the project's source/ folder (progress dialog, cancellable). Returns the copy's path,
 * or null when cancelled; throws on failure.
 */
export async function copyVideoIn(projectDir: string, path: string): Promise<string | null> {
  useWorkspaceStore.setState({ copy: { name: baseName(path), fraction: 0 } })
  try {
    const result = await platform.copyIntoProject(projectDir, path, (fraction) =>
      useWorkspaceStore.setState({ copy: { name: baseName(path), fraction } }),
    )
    if (result.cancelled) return null
    if (!result.ok || !result.path) throw new Error(result.error ?? 'Could not copy the video')
    return result.path
  } finally {
    useWorkspaceStore.setState({ copy: null })
  }
}

let lastSave: Promise<unknown> = Promise.resolve()

/**
 * Writes the project into its workspace folder (continuous save). No-op without a folder. One write at a
 * time, so an older one can't finish last and undo a newer one.
 */
export function saveToWorkspace(): Promise<boolean> {
  const save = lastSave.then(writeProject)
  lastSave = save.catch(() => {})
  return save
}

async function writeProject(): Promise<boolean> {
  const { projectDir, filePath } = useDocumentStore.getState()
  if (!projectDir || !filePath) return false
  const project = useEditorStore.getState().project
  await platform.writeText(filePath, serializeProject(project))
  useDocumentStore.setState({ saveError: null })
  // Another project may have been opened while this one was written: its own state stays.
  if (useDocumentStore.getState().filePath === filePath)
    useDocumentStore.getState().markSaved(filePath, project)
  return true
}
