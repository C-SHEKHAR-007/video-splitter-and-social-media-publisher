import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { PanelSection } from '../ui/Panel'
import { LayerProps } from './LayerProps'
import { MultiLayerProps } from './MultiLayerProps'
import { BackgroundProps, CanvasProps, SafeAreaProps, VideoProps } from './ProjectProps'
import { SourceInfo } from './SourceInfo'

export function PropertiesPanel() {
  const selection = useUiStore((s) => s.selection)
  const layer = useEditorStore((s) =>
    selection.kind === 'layer' ? s.project.layers.find((l) => l.id === selection.id) : undefined,
  )
  const source = useEditorStore((s) => s.project.source)

  return (
    <aside
      className="min-h-0 overflow-y-auto border-l border-line bg-panel/85"
      data-testid="properties-panel"
    >
      {selection.kind === 'layers' ? (
        <MultiLayerProps ids={selection.ids} />
      ) : layer ? (
        <LayerProps key={layer.id} layer={layer} />
      ) : selection.kind === 'video' ? (
        <>
          <VideoProps />
          {source && (
            <PanelSection title="Source">
              <SourceInfo source={source} />
            </PanelSection>
          )}
        </>
      ) : (
        <>
          <PanelSection title="Source">
            {source ? <SourceInfo source={source} /> : <p className="text-faint">No video imported.</p>}
          </PanelSection>
          <CanvasProps />
          <VideoProps />
          <BackgroundProps />
          <SafeAreaProps />
        </>
      )}
    </aside>
  )
}
