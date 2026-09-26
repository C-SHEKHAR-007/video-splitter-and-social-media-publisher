import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { DevSpikePanel } from '../Dev/DevSpikePanel'
import { Field, PanelSection } from '../ui/Panel'
import { SourceInfo } from './SourceInfo'

export function PropertiesPanel() {
  const project = useEditorStore((s) => s.project)
  const { showSafeArea, toggleSafeArea } = useUiStore()
  const { safeArea, background } = project.canvas

  return (
    <aside className="min-h-0 overflow-y-auto border-l border-line bg-panel">
      <PanelSection title="Source">
        {project.source ? (
          <SourceInfo source={project.source} />
        ) : (
          <p className="text-faint">No video imported.</p>
        )}
      </PanelSection>
      <PanelSection title="Project">
        <Field label="Canvas">
          <span className="font-mono">1080 × 1920 (9:16)</span>
        </Field>
        <Field label="Background">
          <span className="flex items-center gap-2">
            <span
              className="h-4 w-4 rounded border border-line"
              style={{ background: background.type === 'color' ? background.color : undefined }}
            />
            <span className="font-mono">
              {background.type === 'color' ? background.color : background.type}
            </span>
          </span>
        </Field>
      </PanelSection>
      <PanelSection
        title="Safe area"
        action={
          <label className="flex items-center gap-1.5 text-muted">
            <input
              type="checkbox"
              checked={showSafeArea}
              onChange={toggleSafeArea}
              className="accent-accent"
            />
            Show
          </label>
        }
      >
        <p className="mb-2 text-faint">
          Approximate area covered by the Reels UI. Keep key text inside the dashed box.
        </p>
        <div className="grid grid-cols-4 gap-1 font-mono text-[12px]">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <div key={side} className="rounded bg-raised px-1.5 py-1 text-center">
              <div className="text-[10px] uppercase text-faint">{side}</div>
              {safeArea[side]}
            </div>
          ))}
        </div>
      </PanelSection>
      <DevSpikePanel />
    </aside>
  )
}
