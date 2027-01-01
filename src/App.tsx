import { useEffect } from 'react'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { useAutoTooltips } from './hooks/useAutoTooltips'
import { connectExportQueue } from './store/exportStore'
import { checkSource, openProject } from './services/project/projectActions'
import { platform } from './platform'
import { flushAutosave, offerRestore, startAutosave } from './services/project/autosave'
import { useDocumentStore } from './store/documentStore'
import { useEditorStore } from './store/editorStore'
import { loadWorkspaceInfo } from './services/workspace'
import { CopyProgress } from './components/Workspace/CopyProgress'
import { HistoryDialog } from './components/Workspace/HistoryDialog'
import { ConfirmDialog } from './components/ui/ConfirmDialog'
import { ExportDrawer } from './components/Export/ExportDrawer'
import { DropZone } from './components/ui/DropZone'
import { ShortcutsOverlay } from './components/ui/ShortcutsOverlay'
import { LayerPanel } from './components/LayerPanel/LayerPanel'
import { PartList } from './components/PartList/PartList'
import { PropertiesPanel } from './components/PropertiesPanel/PropertiesPanel'
import { VideoStage } from './components/Stage/VideoStage'
import { Timeline } from './components/Timeline/Timeline'
import { Transport } from './components/Timeline/Transport'
import { TopBar } from './components/TopBar/TopBar'
import { Toast } from './components/ui/Toast'
import { Welcome } from './components/Brand/Welcome'
import { useUiStore } from './store/uiStore'
import { HomePage } from './components/Home/HomePage'
import { PublishApp } from './components/Publish/PublishApp'
import { JobPanel } from './components/Publish/JobsScreen'
import { VideoPanel } from './components/Publish/VideoPanel'
import { connectPublishing, usePublishStore } from './store/publishStore'

export function App() {
  const mode = usePublishStore((s) => s.mode)
  // Nothing open yet: the full-window home (projects, choose a video) instead of an empty editor.
  const empty = useEditorStore((s) => !s.project.source && s.project.layers.length === 0)
  const blankCanvas = useUiStore((s) => s.blankCanvas)
  const home = empty && !blankCanvas
  const hasSource = useEditorStore((s) => s.project.source !== null)
  useKeyboardShortcuts()
  useAutoTooltips()
  useEffect(() => connectExportQueue(), [])
  useEffect(() => connectPublishing(), [])
  useEffect(() => void loadWorkspaceInfo().catch(() => {}), [])
  // Project files opened from the file manager or command line.
  useEffect(() => platform.onOpenFiles((paths) => paths[0] && void openProject(paths[0])), [])
  // Closing the window or quitting waits for the last edits to be written.
  useEffect(() => platform.onSaveBeforeClose(flushAutosave), [])
  useEffect(() => {
    // A fresh project starts clean; then offer to restore unsaved work, then keep autosaving.
    useDocumentStore.getState().markNew(useEditorStore.getState().project)
    let stop = () => {}
    let live = true
    void offerRestore().then(async (restored) => {
      if (restored) await checkSource()
      if (live) stop = startAutosave()
    })
    return () => {
      live = false
      stop()
    }
  }, [])

  return (
    <>
      {/* The ambient colour behind every surface (index.css). */}
      <div className="app-backdrop" aria-hidden="true">
        <div className="grid-layer" />
      </div>
      <div className="relative grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[48px_minmax(0,1fr)]">
        <TopBar />
        {/* Studio stays mounted while you publish, so switching back is instant. */}
        <div
          className={`min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] ${mode === 'studio' ? 'grid' : 'hidden'}`}
          data-testid="studio"
        >
          {home ? (
            <Welcome />
          ) : (
            <>
              <main className="grid min-h-0 grid-cols-[240px_minmax(0,1fr)_300px]">
                <LayerPanel />
                <VideoStage />
                <PropertiesPanel />
              </main>
              {/* Parts and the timeline need a video; an empty canvas gets the whole height. */}
              {hasSource && (
                <footer className="min-w-0 border-t border-line bg-panel/90">
                  <PartList />
                  <Timeline />
                  <Transport />
                </footer>
              )}
            </>
          )}
        </div>
        {mode === 'home' && <HomePage />}
        {mode === 'publish' && <PublishApp />}
        <VideoPanel />
        <JobPanel />
        <ExportDrawer />
        <Toast />
        <ConfirmDialog />
        <ShortcutsOverlay />
        <HistoryDialog />
        <CopyProgress />
        <DropZone />
      </div>
    </>
  )
}
