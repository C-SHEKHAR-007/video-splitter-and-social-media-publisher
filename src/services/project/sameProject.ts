import { useDocumentStore } from '@/store/documentStore'
import { useEditorStore } from '@/store/editorStore'
import { useWorkspaceStore } from '@/store/workspaceStore'

/**
 * Remembers the open project; the returned check says whether it is still the one open. Slow work
 * (copying a video, listening to its audio) asks before it changes the project, so nothing meant for
 * one project ever lands in another.
 */
export function sameProject(): () => boolean {
  const id = useEditorStore.getState().project.id
  const dir = useDocumentStore.getState().projectDir
  return () => {
    const now = useDocumentStore.getState().projectDir
    // A project without a folder may get its first one meanwhile (the import makes it).
    return useEditorStore.getState().project.id === id && (dir === null || now === dir)
  }
}

export const IMPORT_BUSY =
  'A video is still being added to this project. Wait for it to finish, or cancel the copy.'

/** True while a video is being brought into the open project: opening another one has to wait. */
export function importBusy(): boolean {
  return useWorkspaceStore.getState().importing
}

/** Runs an import; until it ends, no other project can be opened and no other import started. */
export async function whileImporting<T>(run: () => Promise<T>): Promise<T> {
  const outer = importBusy() // an import inside another: the outer one ends it
  useWorkspaceStore.setState({ importing: true })
  try {
    return await run()
  } finally {
    useWorkspaceStore.setState({ importing: outer })
  }
}
