import { platform } from '@/platform'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { usePlaybackStore } from '@/store/playbackStore'

/** Read-only state access for the E2E tests. Only installed in unpackaged builds (where platform.dev exists). */
export function installTestHooks(): void {
  if (!platform.dev) return
  Object.assign(window, {
    __reel: {
      project: () => structuredClone(useEditorStore.getState().project),
      layers: () => structuredClone(useEditorStore.getState().project.layers),
      currentFrame: () => usePlaybackStore.getState().currentFrame,
      queue: () => structuredClone(useExportStore.getState().queue),
    },
  })
}
