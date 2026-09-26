import { useEffect } from 'react'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { connectExportQueue } from './store/exportStore'
import { checkSource } from './services/project/projectActions'
import { offerRestore, startAutosave } from './services/project/autosave'
import { useDocumentStore } from './store/documentStore'
import { useEditorStore } from './store/editorStore'
import { ConfirmDialog } from './components/ui/ConfirmDialog'
import { ExportDrawer } from './components/Export/ExportDrawer'
import { LayerPanel } from './components/LayerPanel/LayerPanel'
import { PartList } from './components/PartList/PartList'
import { PropertiesPanel } from './components/PropertiesPanel/PropertiesPanel'
import { VideoStage } from './components/Stage/VideoStage'
import { Timeline } from './components/Timeline/Timeline'
import { Transport } from './components/Timeline/Transport'
import { TopBar } from './components/TopBar/TopBar'
import { Toast } from './components/ui/Toast'

export function App() {
  useKeyboardShortcuts()
  useEffect(() => connectExportQueue(), [])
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
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[48px_minmax(0,1fr)_auto]">
      <TopBar />
      <main className="grid min-h-0 grid-cols-[240px_minmax(0,1fr)_300px]">
        <LayerPanel />
        <VideoStage />
        <PropertiesPanel />
      </main>
      <footer className="min-w-0 border-t border-line bg-panel">
        <PartList />
        <Timeline />
        <Transport />
      </footer>
      <ExportDrawer />
      <Toast />
      <ConfirmDialog />
    </div>
  )
}
