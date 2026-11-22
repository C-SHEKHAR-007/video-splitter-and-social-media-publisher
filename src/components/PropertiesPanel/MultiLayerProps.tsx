import { useState } from 'react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Trash2,
} from 'lucide-react'
import { anchorRect, layerRect } from '@/layout/anchors'
import type { Rect } from '@/models/geometry'
import type { Layer } from '@/models/layer'
import { useDesignLayout } from '@/hooks/useRenderInput'
import { copyLayers } from '@/services/layerClipboard'
import { useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { layersSelection, useUiStore } from '@/store/uiStore'
import { PanelSection } from '../ui/Panel'
import { Segmented } from '../ui/controls'
import { TextStylePicker } from './TextStyles'

/*
 * Several layers selected (PLAN rev 22): align to each other or to the canvas, distribute, duplicate,
 * copy, delete, lock and hide them together. Each action is one undo step; locked layers keep their
 * place (they still count for the selection's box).
 */

type Edge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

function union(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  }
}

export function MultiLayerProps({ ids }: { ids: string[] }) {
  const all = useEditorStore((s) => s.project.layers)
  const canvas = useEditorStore((s) => s.project.canvas)
  const layout = useDesignLayout()
  const select = useUiStore((s) => s.select)
  const notify = useUiStore((s) => s.notify)
  const [to, setTo] = useState<'selection' | 'canvas'>('selection')
  const layers = all.filter((l) => ids.includes(l.id))
  const rects = new Map(layers.map((l) => [l.id, layerRect(l, layout, canvas)]))
  const box =
    to === 'canvas' ? { x: 0, y: 0, width: canvas.width, height: canvas.height } : union([...rects.values()])
  const movable = layers.filter((l) => !l.locked)

  /** Moves each layer's absolute rect to `place(rect)`, as one undo step. */
  const moveAll = (place: (layer: Layer, r: Rect) => { x: number; y: number }) => {
    const { updateLayer } = useEditorStore.getState()
    beginTransaction()
    for (const l of movable) {
      const r = rects.get(l.id)!
      const at = place(l, r)
      const origin = anchorRect(l.anchor, layout, canvas)
      updateLayer(l.id, { x: Math.round(at.x - origin.x), y: Math.round(at.y - origin.y) })
    }
    commitTransaction()
  }

  const align = (edge: Edge) =>
    moveAll((_l, r) => ({
      x:
        edge === 'left'
          ? box.x
          : edge === 'center'
            ? box.x + (box.width - r.width) / 2
            : edge === 'right'
              ? box.x + box.width - r.width
              : r.x,
      y:
        edge === 'top'
          ? box.y
          : edge === 'middle'
            ? box.y + (box.height - r.height) / 2
            : edge === 'bottom'
              ? box.y + box.height - r.height
              : r.y,
    }))

  /** Equal gaps between neighbours, the outermost two staying where they are. */
  const distribute = (axis: 'x' | 'y') => {
    const size = axis === 'x' ? 'width' : 'height'
    const sorted = [...layers].sort((a, b) => rects.get(a.id)![axis] - rects.get(b.id)![axis])
    const first = rects.get(sorted[0]!.id)!
    const last = rects.get(sorted.at(-1)!.id)!
    const span = last[axis] + last[size] - first[axis]
    const gap = (span - sorted.reduce((t, l) => t + rects.get(l.id)![size], 0)) / (sorted.length - 1)
    const at = new Map<string, number>()
    let pos = first[axis]
    for (const l of sorted) {
      at.set(l.id, pos)
      pos += rects.get(l.id)![size] + gap
    }
    moveAll((l, r) => (axis === 'x' ? { x: at.get(l.id)!, y: r.y } : { x: r.x, y: at.get(l.id)! }))
  }

  const setAll = (patch: Partial<Pick<Layer, 'locked' | 'visible'>>) => {
    const { updateLayer } = useEditorStore.getState()
    beginTransaction()
    for (const l of layers) updateLayer(l.id, patch)
    commitTransaction()
  }

  const button = (
    label: string,
    icon: React.ReactNode,
    run: () => void,
    disabled = false,
    testId?: string,
  ) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={run}
      className="flex h-8 items-center justify-center rounded-md border border-line bg-raised/60 text-muted hover:border-faint hover:text-fg disabled:opacity-30"
    >
      {icon}
    </button>
  )
  const allLocked = layers.every((l) => l.locked)
  const allHidden = layers.every((l) => !l.visible)
  const texts = layers.filter((l) => l.type === 'text')

  return (
    <div data-testid="multi-layer-props">
      <PanelSection title={`${layers.length} layers selected`}>
        <p className="mb-2 text-[12px] text-faint">
          Shift or Ctrl + click adds or removes one. Drag any of them to move them all.
        </p>
        <div className="mb-2">
          <Segmented
            value={to}
            onChange={setTo}
            options={[
              { value: 'selection', label: 'To each other' },
              { value: 'canvas', label: 'To the canvas' },
            ]}
          />
        </div>
        <div className="grid grid-cols-6 gap-1">
          {button(
            'Align left',
            <AlignStartVertical size={15} />,
            () => align('left'),
            !movable.length,
            'multi-align-left',
          )}
          {button(
            'Align centres',
            <AlignCenterVertical size={15} />,
            () => align('center'),
            !movable.length,
            'multi-align-center',
          )}
          {button('Align right', <AlignEndVertical size={15} />, () => align('right'), !movable.length)}
          {button(
            'Align top',
            <AlignStartHorizontal size={15} />,
            () => align('top'),
            !movable.length,
            'multi-align-top',
          )}
          {button(
            'Align middles',
            <AlignCenterHorizontal size={15} />,
            () => align('middle'),
            !movable.length,
          )}
          {button('Align bottom', <AlignEndHorizontal size={15} />, () => align('bottom'), !movable.length)}
        </div>
        <div className="mt-1 grid grid-cols-2 gap-1">
          {button(
            'Distribute across (3 or more)',
            <AlignHorizontalDistributeCenter size={15} />,
            () => distribute('x'),
            layers.length < 3 || !movable.length,
            'multi-distribute-x',
          )}
          {button(
            'Distribute down (3 or more)',
            <AlignVerticalDistributeCenter size={15} />,
            () => distribute('y'),
            layers.length < 3 || !movable.length,
          )}
        </div>
      </PanelSection>
      {texts.length > 0 && (
        <PanelSection
          title={texts.length === layers.length ? 'Text style' : `Text style (${texts.length} text layers)`}
        >
          <TextStylePicker layers={texts} />
        </PanelSection>
      )}
      <PanelSection title="Layers">
        <div className="grid grid-cols-5 gap-1">
          {button(
            'Duplicate (Ctrl+D)',
            <CopyPlus size={15} />,
            () => select(layersSelection(useEditorStore.getState().duplicateLayers(ids))),
            false,
            'multi-duplicate',
          )}
          {button(
            'Copy (Ctrl+C)',
            <Copy size={15} />,
            () => notify(`Copied ${copyLayers(ids)} layers`),
            false,
            'multi-copy',
          )}
          {button(
            allLocked ? 'Unlock all' : 'Lock all',
            allLocked ? <LockOpen size={15} /> : <Lock size={15} />,
            () => setAll({ locked: !allLocked }),
          )}
          {button(
            allHidden ? 'Show all' : 'Hide all',
            allHidden ? <Eye size={15} /> : <EyeOff size={15} />,
            () => setAll({ visible: allHidden }),
          )}
          {button(
            'Delete (Del)',
            <Trash2 size={15} />,
            () => {
              useEditorStore.getState().removeLayers(ids)
              select({ kind: 'none' })
            },
            false,
            'multi-delete',
          )}
        </div>
      </PanelSection>
    </div>
  )
}
