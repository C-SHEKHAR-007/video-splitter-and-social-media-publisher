import { useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Film,
  Image,
  Lock,
  LockOpen,
  Stamp,
  Trash2,
  Type,
} from 'lucide-react'
import type { Layer } from '@/models/layer'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import { fileToAsset, pickImageFile } from '@/services/importImage'
import { importVideo } from '@/services/importVideo'
import { useDesignLayout } from '@/hooks/useRenderInput'
import { useEditorStore } from '@/store/editorStore'
import { useRenderStore } from '@/store/renderStore'
import { toggleLayer, useUiStore } from '@/store/uiStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'

export function LayerPanel() {
  const layers = useEditorStore((s) => s.project.layers)
  const hasSource = useEditorStore((s) => s.project.source !== null)
  const addLayer = useEditorStore((s) => s.addLayer)
  const select = useUiStore((s) => s.select)
  const layout = useDesignLayout()
  const canvas = useEditorStore((s) => s.project.canvas)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const onImport = async () => {
    setBusy(true)
    setMessage(await importVideo())
    setBusy(false)
  }

  const addText = () => {
    const layer = createTextLayer(canvas, layout)
    addLayer(layer)
    select({ kind: 'layer', id: layer.id })
  }

  const addImage = async (kind: 'image' | 'logo') => {
    try {
      const file = await pickImageFile()
      if (!file) return
      const { asset, warning } = await fileToAsset(file)
      const layer = createImageLayer(asset, canvas, { kind })
      addLayer(layer, asset)
      select({ kind: 'layer', id: layer.id })
      setMessage(warning)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-line bg-panel/85">
      <PanelSection title="Source">
        <Button
          className="w-full justify-center"
          icon={<Film size={15} />}
          disabled={busy}
          onClick={onImport}
        >
          {busy ? 'Opening…' : hasSource ? 'Replace video' : 'Import video'}
        </Button>
      </PanelSection>
      <PanelSection title="Add">
        <div className="grid grid-cols-3 gap-1.5">
          <AddButton icon={<Type size={16} />} label="Text" onClick={addText} />
          <AddButton icon={<Image size={16} />} label="Image" onClick={() => void addImage('image')} />
          <AddButton icon={<Stamp size={16} />} label="Logo" onClick={() => void addImage('logo')} />
        </div>
        {message && (
          <p role="alert" className="mt-2 break-words text-warn">
            {message}
          </p>
        )}
      </PanelSection>
      <PanelSection title={`Layers${layers.length ? ` · ${layers.length}` : ''}`}>
        {layers.length > 0 && <LayerList layers={layers} />}
        {hasSource ? (
          <VideoRow />
        ) : (
          <p className="text-faint">Import a video; text and images you add appear here, topmost first.</p>
        )}
      </PanelSection>
    </aside>
  )
}

/** The video itself: below every layer. Selecting it shows its position and size. */
function VideoRow() {
  const selected = useUiStore((s) => s.selection.kind === 'video')
  const select = useUiStore((s) => s.select)
  const vf = useEditorStore((s) => s.project.videoFrame)
  return (
    <button
      type="button"
      data-testid="video-row"
      data-selected={selected}
      onClick={() => select({ kind: 'video' })}
      className={`-mx-1 mt-0.5 flex h-8 w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1.5 text-left ${selected ? 'bg-video/15 text-fg' : 'hover:bg-raised'}`}
    >
      <Film size={14} className="text-video" />
      <span className="flex-1">Video</span>
      <span className="font-mono text-[11px] text-faint">
        {vf.width}×{vf.height}
      </span>
    </button>
  )
}

function AddButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-14 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-raised/70 text-[12px] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all hover:border-accent/50 hover:bg-accent/10 hover:text-fg"
    >
      {icon}
      {label}
    </button>
  )
}

/** Topmost layer first. Drag rows to reorder. */
function LayerList({ layers }: { layers: Layer[] }) {
  const moveLayer = useEditorStore((s) => s.moveLayer)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const rows = [...layers].reverse()

  return (
    <ul className="-mx-1 space-y-0.5" data-testid="layer-list">
      {rows.map((layer, row) => (
        <li
          key={layer.id}
          draggable
          onDragStart={(e) => {
            setDragId(layer.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setOverIndex(row)
          }}
          onDragEnd={() => {
            setDragId(null)
            setOverIndex(null)
          }}
          onDrop={(e) => {
            e.preventDefault()
            if (dragId) {
              // The drop indicator means "above this row". Moving down the list (to a lower z), the dragged
              // layer's own removal shifts indexes, so it lands right above the target.
              const from = layers.findIndex((l) => l.id === dragId)
              const target = layers.length - 1 - row
              moveLayer(dragId, from > target ? target + 1 : target)
            }
            setDragId(null)
            setOverIndex(null)
          }}
          className={
            overIndex === row && dragId !== layer.id
              ? 'border-t-2 border-accent'
              : 'border-t-2 border-transparent'
          }
        >
          <LayerRow layer={layer} zIndex={layers.length - 1 - row} count={layers.length} />
        </li>
      ))}
    </ul>
  )
}

function LayerRow({ layer, zIndex, count }: { layer: Layer; zIndex: number; count: number }) {
  const { updateLayer, removeLayer, duplicateLayer, moveLayer } = useEditorStore.getState()
  const selected = useUiStore((s) => s.selection.kind === 'layer' && s.selection.id === layer.id)
  // One of several selected (Shift/Ctrl+click): highlighted, without the single-layer buttons.
  const inGroup = useUiStore((s) => s.selection.kind === 'layers' && s.selection.ids.includes(layer.id))
  const select = useUiStore((s) => s.select)
  const overflow = useRenderStore((s) => Boolean(s.overflow[layer.id]))
  const [renaming, setRenaming] = useState(false)

  const icon = layer.type === 'text' ? <Type size={14} /> : <Image size={14} />
  return (
    <div
      data-testid="layer-row"
      data-selected={selected || inGroup}
      className={`group flex h-8 items-center gap-1.5 rounded-md px-1.5 ${selected || inGroup ? 'bg-accent-soft text-fg' : 'hover:bg-raised'}`}
      onClick={(e) =>
        select(
          e.shiftKey || e.ctrlKey || e.metaKey
            ? toggleLayer(useUiStore.getState().selection, layer.id)
            : { kind: 'layer', id: layer.id },
        )
      }
    >
      <span className={overflow ? 'text-warn' : 'text-muted'}>{icon}</span>
      {renaming ? (
        <input
          autoFocus
          defaultValue={layer.name}
          className="h-6 min-w-0 flex-1 rounded border border-faint bg-app px-1 text-[12px] focus:outline-none"
          onBlur={(e) => {
            updateLayer(layer.id, { name: e.target.value.trim() || layer.name })
            setRenaming(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
        />
      ) : (
        <span
          className={`min-w-0 flex-1 truncate ${layer.visible ? '' : 'text-faint line-through'}`}
          onDoubleClick={() => setRenaming(true)}
        >
          {layer.type === 'text' && layer.name === 'Text'
            ? layer.text.split('\n')[0] || layer.name
            : layer.name}
        </span>
      )}
      <div className={`flex items-center ${selected ? '' : 'opacity-0 group-hover:opacity-100'}`}>
        {selected && (
          <>
            <RowButton
              label="Bring forward"
              disabled={zIndex === count - 1}
              onClick={() => moveLayer(layer.id, zIndex + 1)}
            >
              <ChevronUp size={14} />
            </RowButton>
            <RowButton
              label="Send backward"
              disabled={zIndex === 0}
              onClick={() => moveLayer(layer.id, zIndex - 1)}
            >
              <ChevronDown size={14} />
            </RowButton>
            <RowButton
              label="Duplicate (Ctrl+D)"
              onClick={() => {
                const id = duplicateLayer(layer.id)
                if (id) select({ kind: 'layer', id })
              }}
            >
              <Copy size={13} />
            </RowButton>
            <RowButton
              label="Delete (Del)"
              onClick={() => {
                removeLayer(layer.id)
                select({ kind: 'none' })
              }}
            >
              <Trash2 size={13} />
            </RowButton>
          </>
        )}
        <RowButton
          label={layer.locked ? 'Unlock' : 'Lock'}
          onClick={() => updateLayer(layer.id, { locked: !layer.locked })}
        >
          {layer.locked ? <Lock size={13} /> : <LockOpen size={13} />}
        </RowButton>
        <RowButton
          label={layer.visible ? 'Hide' : 'Show'}
          onClick={() => updateLayer(layer.id, { visible: !layer.visible })}
        >
          {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
        </RowButton>
      </div>
    </div>
  )
}

function RowButton({
  label,
  children,
  onClick,
  disabled,
}: {
  label: string
  children: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-raised hover:text-fg disabled:opacity-30"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}
