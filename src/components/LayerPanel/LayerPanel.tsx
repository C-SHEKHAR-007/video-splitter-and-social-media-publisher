import { useState, type ReactNode } from 'react'
import { Film, Image, Stamp, Type } from 'lucide-react'
import { importVideo } from '@/services/importVideo'
import { useEditorStore } from '@/store/editorStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'

export function LayerPanel() {
  const layers = useEditorStore((s) => s.project.layers)
  const hasSource = useEditorStore((s) => s.project.source !== null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onImport = async () => {
    setBusy(true)
    setError(await importVideo())
    setBusy(false)
  }

  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-line bg-panel">
      <PanelSection title="Source">
        <Button
          className="w-full justify-center"
          icon={<Film size={15} />}
          disabled={busy}
          onClick={onImport}
        >
          {busy ? 'Opening…' : hasSource ? 'Replace video' : 'Import video'}
        </Button>
        {error && (
          <p role="alert" className="mt-2 break-words text-warn">
            {error}
          </p>
        )}
      </PanelSection>
      <PanelSection title="Add">
        <div className="grid grid-cols-3 gap-1.5">
          <AddButton icon={<Type size={16} />} label="Text" />
          <AddButton icon={<Image size={16} />} label="Image" />
          <AddButton icon={<Stamp size={16} />} label="Logo" />
        </div>
      </PanelSection>
      <PanelSection title="Layers">
        {layers.length === 0 ? (
          <p className="text-faint">No layers yet. Text and images you add appear here, top to bottom.</p>
        ) : null}
      </PanelSection>
    </aside>
  )
}

function AddButton({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <button
      type="button"
      disabled
      title="Coming in Phase 3"
      className="flex h-14 flex-col items-center justify-center gap-1 rounded-md border border-line bg-raised text-[12px] disabled:opacity-40"
    >
      {icon}
      {label}
    </button>
  )
}
