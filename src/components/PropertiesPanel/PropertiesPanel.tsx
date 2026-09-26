import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { DevSpikePanel } from '../Dev/DevSpikePanel'
import { PanelSection } from '../ui/Panel'
import { LayerProps } from './LayerProps'
import { BackgroundProps, SafeAreaProps, VideoFrameProps } from './ProjectProps'
import { SourceInfo } from './SourceInfo'

export function PropertiesPanel() {
  const selection = useUiStore((s) => s.selection)
  const layer = useEditorStore((s) =>
    selection.kind === 'layer' ? s.project.layers.find((l) => l.id === selection.id) : undefined,
  )
  const source = useEditorStore((s) => s.project.source)

  return (
    <aside className="min-h-0 overflow-y-auto border-l border-line bg-panel" data-testid="properties-panel">
      {layer ? (
        <LayerProps key={layer.id} layer={layer} />
      ) : (
        <>
          <PanelSection title="Source">
            {source ? <SourceInfo source={source} /> : <p className="text-faint">No video imported.</p>}
          </PanelSection>
          <VideoFrameProps />
          <BackgroundProps />
          <SafeAreaProps />
          <DevSpikePanel />
        </>
      )}
    </aside>
  )
}
