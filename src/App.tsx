import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { LayerPanel } from './components/LayerPanel/LayerPanel'
import { PartList } from './components/PartList/PartList'
import { PropertiesPanel } from './components/PropertiesPanel/PropertiesPanel'
import { VideoStage } from './components/Stage/VideoStage'
import { Timeline } from './components/Timeline/Timeline'
import { Transport } from './components/Timeline/Transport'
import { TopBar } from './components/TopBar/TopBar'

export function App() {
  useKeyboardShortcuts()

  return (
    <div className="grid h-full grid-rows-[48px_minmax(0,1fr)_auto]">
      <TopBar />
      <main className="grid min-h-0 grid-cols-[240px_minmax(0,1fr)_300px]">
        <LayerPanel />
        <VideoStage />
        <PropertiesPanel />
      </main>
      <footer className="border-t border-line bg-panel">
        <PartList />
        <Timeline />
        <Transport />
      </footer>
    </div>
  )
}
