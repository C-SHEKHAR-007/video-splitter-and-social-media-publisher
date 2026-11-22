import { platform } from '@/platform'
import { safeAreaIntrusions } from '@/services/preflightChecks'
import { useEditorStore } from '@/store/editorStore'
import { useExportStore } from '@/store/exportStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { usePublishStore, type Mode } from '@/store/publishStore'

/**
 * State access for the E2E tests, plus the start mode (most tests begin in Studio; the app opens on
 * Home). Only installed in unpackaged builds.
 */
export function installTestHooks(): void {
  if (!platform.appInfo.dev) return
  Object.assign(window, {
    __reel: {
      project: () => structuredClone(useEditorStore.getState().project),
      layers: () => structuredClone(useEditorStore.getState().project.layers),
      updateLayer: (id: string, patch: Record<string, unknown>) =>
        useEditorStore.getState().updateLayer(id, patch),
      currentFrame: () => usePlaybackStore.getState().currentFrame,
      queue: () => structuredClone(useExportStore.getState().queue),
      safeAreaIntrusions: () => safeAreaIntrusions(useEditorStore.getState().project),
      setMode: (mode: Mode) => usePublishStore.getState().setMode(mode),
    },
  })
}
