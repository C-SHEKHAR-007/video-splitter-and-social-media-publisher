import { platform } from '@/platform'
import { useEditorStore } from '@/store/editorStore'

export const VIDEO_FILTERS = [{ name: 'Video', extensions: ['mp4', 'm4v', 'mov', 'webm', 'mkv'] }]

/** Pick → probe → store. Returns an error message, or null on success or cancel. */
export async function importVideo(knownPath?: string): Promise<string | null> {
  try {
    const path = knownPath ?? (await platform.openFile({ title: 'Import video', filters: VIDEO_FILTERS }))
    if (!path) return null
    const info = await platform.probe(path)
    useEditorStore.getState().setSource({ ...info, path })
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
