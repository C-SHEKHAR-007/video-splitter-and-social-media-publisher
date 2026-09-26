import { platform } from '@/platform'
import { safeAreaIntrusions } from '@/services/preflightChecks'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { usePlaybackStore } from '@/store/playbackStore'

/** Read-only state access for the E2E tests. Only installed in unpackaged builds. */
export function installTestHooks(): void {
  if (!platform.appInfo.dev) return
  Object.assign(window, {
    __reel: {
      project: () => structuredClone(useEditorStore.getState().project),
      layers: () => structuredClone(useEditorStore.getState().project.layers),
      currentFrame: () => usePlaybackStore.getState().currentFrame,
      queue: () => structuredClone(useExportStore.getState().queue),
      safeAreaIntrusions: () => safeAreaIntrusions(useEditorStore.getState().project),
    },
  })
}
