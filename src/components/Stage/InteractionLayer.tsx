import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { anchorRect, layerRect } from '@/layout/anchors'
import type { Layout } from '@/layout/computeLayout'
import { normalizeAngle, snapAngle, snapRect, type SnapTargets } from '@/layout/snapping'
import { angleTo, HANDLES, hitTest, resizeRect, roundRect, type Handle, type Point } from '@/layout/transform'
import { DESIGN_HEIGHT, DESIGN_WIDTH, type Rect } from '@/models/geometry'
import type { Layer } from '@/models/layer'
import { useEditorStore } from '@/store/editorStore'
import { useRenderStore } from '@/store/renderStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { SnapGuides } from './Guides'

const SNAP_PX = 6 // on screen

function snapTargets(
  layout: Layout | null,
  layers: Layer[],
  movingId: string,
  safe: Rect | null,
): SnapTargets {
  const x = [0, DESIGN_WIDTH / 2, DESIGN_WIDTH]
  const y = [0, DESIGN_HEIGHT / 2, DESIGN_HEIGHT]
  if (layout) {
    const { top, bottom } = layout.zones
    y.push(
      layout.video.y,
      layout.video.y + layout.video.height,
      top.y + top.height / 2,
      bottom.y + bottom.height / 2,
    )
  }
  if (safe) {
    x.push(safe.x, safe.x + safe.width)
    y.push(safe.y, safe.y + safe.height)
  }
  for (const other of layers) {
    if (other.id === movingId || !other.visible || other.rotation) continue
    const r = layerRect(other, layout)
    x.push(r.x, r.x + r.width / 2, r.x + r.width)
    y.push(r.y, r.y + r.height / 2, r.y + r.height)
  }
  return { x, y }
}

/** Click to select, drag to move; handles resize and rotate. Everything here is in design px. */
export function InteractionLayer({ layout, scale }: { layout: Layout | null; scale: number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const layers = useEditorStore((s) => s.project.layers)
  const safeArea = useEditorStore((s) => s.project.canvas.safeArea)
  const updateLayer = useEditorStore((s) => s.updateLayer)
  const selection = useUiStore((s) => s.selection)
  const select = useUiStore((s) => s.select)
  const requestTextFocus = useUiStore((s) => s.requestTextFocus)
  const overflow = useRenderStore((s) => s.overflow)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] } | null>(null)

  const selected = selection.kind === 'layer' ? layers.find((l) => l.id === selection.id) : undefined
  const safe: Rect = {
    x: safeArea.left,
    y: safeArea.top,
    width: DESIGN_WIDTH - safeArea.left - safeArea.right,
    height: DESIGN_HEIGHT - safeArea.top - safeArea.bottom,
  }

  const toDesign = (e: { clientX: number; clientY: number }): Point => {
    const box = rootRef.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale }
  }

  /** Runs a drag as one undo transaction; `onMove` gets the pointer delta in design px. */
  const drag = (e: ReactPointerEvent, onMove: (delta: Point, ev: PointerEvent, at: Point) => void) => {
    e.preventDefault()
    e.stopPropagation()
    const start = toDesign(e)
    let moved = false
    const move = (ev: PointerEvent) => {
      const at = toDesign(ev)
      const delta = { x: at.x - start.x, y: at.y - start.y }
      if (!moved && Math.hypot(delta.x, delta.y) * scale < 2) return
      if (!moved) beginTransaction()
      moved = true
      onMove(delta, ev, at)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) commitTransaction()
      setGuides(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const writeRect = (layer: Layer, rect: Rect) => {
    const origin = anchorRect(layer.anchor, layout)
    const r = roundRect(rect)
    updateLayer(layer.id, { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height })
  }

  const startMove = (e: ReactPointerEvent, layer: Layer) => {
    if (layer.locked) return
    const startRect = layerRect(layer, layout)
    const targets = snapTargets(layout, layers, layer.id, safe)
    drag(e, (delta, ev) => {
      const moved = { ...startRect, x: startRect.x + delta.x, y: startRect.y + delta.y }
      if (ev.altKey || layer.rotation) {
        setGuides(null)
        writeRect(layer, moved)
        return
      }
      const snapped = snapRect(moved, targets, SNAP_PX / scale)
      setGuides(snapped.guides.x.length || snapped.guides.y.length ? snapped.guides : null)
      writeRect(layer, { ...moved, x: snapped.x, y: snapped.y })
    })
  }

  const startResize = (e: ReactPointerEvent, layer: Layer, handle: Handle) => {
    const startRect = layerRect(layer, layout)
    const corner = handle.sx !== 0 && handle.sy !== 0
    drag(e, (delta, ev) => {
      // Images keep their aspect on corners unless Shift; text is free unless Shift.
      const keepAspect = corner && (layer.type === 'image' ? !ev.shiftKey : ev.shiftKey)
      writeRect(layer, resizeRect(startRect, layer.rotation, handle, delta, { keepAspect, minSize: 16 }))
    })
  }

  const startRotate = (e: ReactPointerEvent, layer: Layer) => {
    const rect = layerRect(layer, layout)
    drag(e, (_delta, ev, at) => {
      const raw = normalizeAngle(angleTo(rect, at))
      const rotation = ev.shiftKey ? snapAngle(raw, 15, 7.5) : snapAngle(raw, 90, 3)
      updateLayer(layer.id, { rotation: Math.round(rotation * 10) / 10 })
    })
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    const p = toDesign(e)
    const hit = [...layers].reverse().find((l) => l.visible && hitTest(p, layerRect(l, layout), l.rotation))
    if (!hit) {
      select({ kind: 'none' })
      return
    }
    select({ kind: 'layer', id: hit.id })
    startMove(e, hit)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const p = toDesign(e)
    const hit = [...layers].reverse().find((l) => l.visible && hitTest(p, layerRect(l, layout), l.rotation))
    if (hit?.type === 'text') requestTextFocus()
  }

  const line = 2 / scale
  const handleSize = 12 / scale

  return (
    <div
      ref={rootRef}
      data-testid="interaction-layer"
      className="absolute inset-0"
      style={{ width: DESIGN_WIDTH, height: DESIGN_HEIGHT }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      <SnapGuides guides={guides} scale={scale} />
      {selected && selected.visible && (
        <SelectionBox
          layer={selected}
          rect={layerRect(selected, layout)}
          line={line}
          handleSize={handleSize}
          overflow={Boolean(overflow[selected.id])}
          onMove={(e) => startMove(e, selected)}
          onResize={(e, h) => startResize(e, selected, h)}
          onRotate={(e) => startRotate(e, selected)}
        />
      )}
    </div>
  )
}

function SelectionBox(props: {
  layer: Layer
  rect: Rect
  line: number
  handleSize: number
  overflow: boolean
  onMove: (e: ReactPointerEvent) => void
  onResize: (e: ReactPointerEvent, h: Handle) => void
  onRotate: (e: ReactPointerEvent) => void
}) {
  const { layer, rect, line, handleSize: hs, overflow } = props
  const color = overflow ? 'var(--color-warn)' : 'var(--color-accent)'
  return (
    <div
      data-testid="selection-box"
      data-overflow={overflow}
      className="absolute"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
        outline: `${line}px ${overflow ? 'dashed' : 'solid'} ${color}`,
        cursor: layer.locked ? 'default' : 'move',
      }}
      onPointerDown={(e) => {
        if (e.button === 0) props.onMove(e)
      }}
    >
      {!layer.locked && (
        <>
          {HANDLES.map((h) => (
            <div
              key={h.id}
              data-handle={h.id}
              className="absolute rounded-full bg-white"
              style={{
                left: `${((h.sx + 1) / 2) * 100}%`,
                top: `${((h.sy + 1) / 2) * 100}%`,
                width: hs,
                height: hs,
                transform: 'translate(-50%, -50%)',
                border: `${line}px solid ${color}`,
                cursor: h.cursor,
              }}
              onPointerDown={(e) => props.onResize(e, h)}
            />
          ))}
          <div
            data-handle="rotate"
            className="absolute rounded-full bg-white"
            style={{
              left: '50%',
              top: -hs * 3.5,
              width: hs * 1.2,
              height: hs * 1.2,
              transform: 'translate(-50%, -50%)',
              border: `${line}px solid ${color}`,
              cursor: 'grab',
            }}
            onPointerDown={props.onRotate}
          />
        </>
      )}
    </div>
  )
}
