import { platform } from '@/platform'
import { useEditorStore } from '@/store/editorStore'
import { usePublishStore } from '@/store/publishStore'
import { IMPORT_BUSY, importBusy, sameProject, whileImporting } from './project/sameProject'
import { copyVideoIn, ensureProjectDir, saveToWorkspace } from './workspace'

export const VIDEO_FILTERS = [{ name: 'Video', extensions: ['mp4', 'm4v', 'mov', 'webm', 'mkv'] }]

const stem = (path: string) => (path.split(/[/\\]/).pop() ?? path).replace(/\.[^.]+$/, '')

/**
 * Pick → probe → copy into the project's workspace folder → store (revision 5). The original file is never
 * touched; everything after this works on the copy. Returns an error message, or null on success or cancel.
 */
export async function importVideo(knownPath?: string): Promise<string | null> {
  try {
    const path = knownPath ?? (await platform.openFile({ title: 'Import video', filters: VIDEO_FILTERS }))
    if (!path) return null
    if (importBusy()) return IMPORT_BUSY
    return await whileImporting(() => bringIn(path))
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  }
}

async function bringIn(path: string): Promise<string | null> {
  await platform.probe(path) // a file ffmpeg can't read is refused before anything is copied
  const editor = useEditorStore.getState()
  if (!editor.project.source && editor.project.name === 'Untitled') editor.setProjectName(stem(path))
  const stillOpen = sameProject()
  const projectDir = await ensureProjectDir()
  const copy = await copyVideoIn(projectDir, path)
  if (!copy) return null
  const info = await platform.probe(copy)
  // Never into another project: it would lose its own video and every split.
  if (!stillOpen()) return 'Another project was opened meanwhile, so the video was not added.'
  useEditorStore.getState().setSource({ ...info, path: copy })
  usePublishStore.getState().setMode('studio')
  await saveToWorkspace()
  return null
}
