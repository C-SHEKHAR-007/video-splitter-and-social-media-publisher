import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { anchorRect, layerRect } from '@/layout/anchors'
import type { Layout } from '@/layout/computeLayout'
import { normalizeAngle, snapAngle, snapRect, type SnapTargets } from '@/layout/snapping'
import { angleTo, HANDLES, hitTest, resizeRect, roundRect, type Handle, type Point } from '@/layout/transform'
import type { Rect, Size } from '@/models/geometry'
import type { Layer } from '@/models/layer'
import { useEditorStore } from '@/store/editorStore'
import { useRenderStore } from '@/store/renderStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { toggleLayer, useUiStore } from '@/store/uiStore'
import { SnapGuides } from './Guides'

const SNAP_PX = 6 // on screen

/** Moves focus out of a text field so it commits its edit (one undo step) before a stage gesture. */
function blurFields(): void {
  const el = document.activeElement
  if (el instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) el.blur()
}
const CORNERS = HANDLES.filter((h) => h.sx !== 0 && h.sy !== 0)

function snapTargets(
  canvas: Size,
  layout: Layout | null,
  layers: Layer[],
  moving: string | ReadonlySet<string>,
  safe: Rect | null,
): SnapTargets {
  const isMoving = (id: string) => (typeof moving === 'string' ? id === moving : moving.has(id))
  const x = [0, canvas.width / 2, canvas.width]
  const y = [0, canvas.height / 2, canvas.height]
  if (layout && moving !== 'video') {
    const v = layout.video
    x.push(v.x, v.x + v.width / 2, v.x + v.width)
    y.push(v.y, v.y + v.height / 2, v.y + v.height)
    const { top, bottom } = layout.zones
    if (top.height > 0) y.push(top.y + top.height / 2)
    if (bottom.height > 0) y.push(bottom.y + bottom.height / 2)
  }
  if (safe) {
    x.push(safe.x, safe.x + safe.width)
    y.push(safe.y, safe.y + safe.height)
  }
  for (const other of layers) {
    if (isMoving(other.id) || !other.visible || other.rotation) continue
    const r = layerRect(other, layout, canvas)
    x.push(r.x, r.x + r.width / 2, r.x + r.width)
    y.push(r.y, r.y + r.height / 2, r.y + r.height)
  }
  return { x, y }
}

/**
 * Click to select, drag to move; handles resize and rotate. Layers are above the video, so they are hit first;
 * clicking the video selects the video itself, which moves and resizes (aspect locked) like a layer.
 * Everything here is in canvas px.
 */
export function InteractionLayer({ layout, scale }: { layout: Layout | null; scale: number }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const layers = useEditorStore((s) => s.project.layers)
  const canvas = useEditorStore((s) => s.project.canvas)
  const hasSource = useEditorStore((s) => s.project.source !== null)
  const updateLayer = useEditorStore((s) => s.updateLayer)
  const setVideoFrame = useEditorStore((s) => s.setVideoFrame)
  const selection = useUiStore((s) => s.selection)
  const select = useUiStore((s) => s.select)
  const requestTextFocus = useUiStore((s) => s.requestTextFocus)
  const overflow = useRenderStore((s) => s.overflow)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] } | null>(null)

  const selected = selection.kind === 'layer' ? layers.find((l) => l.id === selection.id) : undefined
  const groupIds = selection.kind === 'layers' ? selection.ids : []
  const group = layers.filter((l) => groupIds.includes(l.id) && l.visible)
  const { safeArea: sa } = canvas
  const safe: Rect | null = canvas.safeAreaEnabled
    ? {
        x: sa.left,
        y: sa.top,
        width: canvas.width - sa.left - sa.right,
        height: canvas.height - sa.top - sa.bottom,
      }
    : null

  const toDesign = (e: { clientX: number; clientY: number }): Point => {
    const box = rootRef.current!.getBoundingClientRect()
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale }
  }

  /** Runs a drag as one undo transaction; `onMove` gets the pointer delta in canvas px. */
  const drag = (e: ReactPointerEvent, onMove: (delta: Point, ev: PointerEvent, at: Point) => void) => {
    blurFields()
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

  const snapped = (rect: Rect, targets: SnapTargets, ev: PointerEvent): Rect => {
    if (ev.altKey) {
      setGuides(null)
      return rect
    }
    const s = snapRect(rect, targets, SNAP_PX / scale)
    setGuides(s.guides.x.length || s.guides.y.length ? s.guides : null)
    return { ...rect, x: s.x, y: s.y }
  }

  const writeRect = (layer: Layer, rect: Rect) => {
    const origin = anchorRect(layer.anchor, layout, canvas)
    const r = roundRect(rect)
    updateLayer(layer.id, { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height })
  }

  const startMove = (e: ReactPointerEvent, layer: Layer) => {
    if (layer.locked) return
    const startRect = layerRect(layer, layout, canvas)
    const targets = snapTargets(canvas, layout, layers, layer.id, safe)
    drag(e, (delta, ev) => {
      const moved = { ...startRect, x: startRect.x + delta.x, y: startRect.y + delta.y }
      writeRect(layer, layer.rotation ? moved : snapped(moved, targets, ev))
    })
  }

  const startResize = (e: ReactPointerEvent, layer: Layer, handle: Handle) => {
    const startRect = layerRect(layer, layout, canvas)
    const corner = handle.sx !== 0 && handle.sy !== 0
    drag(e, (delta, ev) => {
      // Images keep their aspect on corners unless Shift; text is free unless Shift.
      const keepAspect = corner && (layer.type === 'image' ? !ev.shiftKey : ev.shiftKey)
      writeRect(layer, resizeRect(startRect, layer.rotation, handle, delta, { keepAspect, minSize: 16 }))
    })
  }

  const startRotate = (e: ReactPointerEvent, layer: Layer) => {
    const rect = layerRect(layer, layout, canvas)
    drag(e, (_delta, ev, at) => {
      const raw = normalizeAngle(angleTo(rect, at))
      const rotation = ev.shiftKey ? snapAngle(raw, 15, 7.5) : snapAngle(raw, 90, 3)
      updateLayer(layer.id, { rotation: Math.round(rotation * 10) / 10 })
    })
  }

  /** Several layers move together; snapping uses their bounding box. Locked ones stay. */
  const startGroupMove = (e: ReactPointerEvent, ids: readonly string[]) => {
    const moving = layers.filter((l) => ids.includes(l.id) && !l.locked)
    if (!moving.length) return
    const starts = moving.map((l) => layerRect(l, layout, canvas))
    const box = unionRect(starts)
    const targets = snapTargets(canvas, layout, layers, new Set(ids), safe)
    const free = moving.some((l) => l.rotation)
    drag(e, (delta, ev) => {
      const moved = { ...box, x: box.x + delta.x, y: box.y + delta.y }
      const to = free ? moved : snapped(moved, targets, ev)
      const dx = to.x - box.x
      const dy = to.y - box.y
      moving.forEach((l, i) => writeRect(l, { ...starts[i]!, x: starts[i]!.x + dx, y: starts[i]!.y + dy }))
    })
  }

  const videoRect = () => useEditorStore.getState().project.videoFrame

  const startVideoMove = (e: ReactPointerEvent) => {
    const start = videoRect()
    const targets = snapTargets(canvas, layout, layers, 'video', safe)
    drag(e, (delta, ev) =>
      setVideoFrame(
        roundRect(snapped({ ...start, x: start.x + delta.x, y: start.y + delta.y }, targets, ev)),
      ),
    )
  }

  const startVideoResize = (e: ReactPointerEvent, handle: Handle) => {
    const start = videoRect()
    drag(e, (delta) =>
      setVideoFrame(roundRect(resizeRect(start, 0, handle, delta, { keepAspect: true, minSize: 32 }))),
    )
  }

  const hitLayer = (p: Point) =>
    [...layers].reverse().find((l) => l.visible && hitTest(p, layerRect(l, layout, canvas), l.rotation))

  const onPointerDown = (e: ReactPointerEvent) => {
    blurFields()
    if (e.button !== 0) return
    const p = toDesign(e)
    const hit = hitLayer(p)
    if (hit && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      // Shift/Ctrl+click adds the layer to the selection, or takes it out.
      select(toggleLayer(selection, hit.id))
    } else if (hit && selection.kind === 'layers' && selection.ids.includes(hit.id)) {
      startGroupMove(e, selection.ids)
    } else if (hit) {
      select({ kind: 'layer', id: hit.id })
      startMove(e, hit)
    } else if (hasSource && hitTest(p, videoRect(), 0)) {
      select({ kind: 'video' })
      startVideoMove(e)
    } else {
      select({ kind: 'none' })
    }
  }

  /**
   * A selection box covers what lies above it: a click there on another (topmost) layer selects that
   * layer, as anywhere else on the stage, instead of moving what is selected.
   */
  const passThrough = (e: ReactPointerEvent, selectedId: string | null): boolean => {
    const hit = hitLayer(toDesign(e))
    if (!hit || hit.id === selectedId) return false
    e.stopPropagation()
    onPointerDown(e)
    return true
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    if (hitLayer(toDesign(e))?.type === 'text') requestTextFocus()
  }

  const line = 2 / scale
  const handleSize = 12 / scale

  return (
    <div
      ref={rootRef}
      data-testid="interaction-layer"
      className="absolute inset-0"
      style={{ width: canvas.width, height: canvas.height }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      <SnapGuides guides={guides} scale={scale} width={canvas.width} height={canvas.height} />
      {selection.kind === 'video' && hasSource && (
        <SelectionBox
          testId="video-selection"
          rect={videoRect()}
          rotation={0}
          line={line}
          handleSize={handleSize}
          color="var(--color-video)"
          handles={CORNERS}
          onMove={(e) => passThrough(e, null) || startVideoMove(e)}
          onResize={startVideoResize}
        />
      )}
      {group.map((l) => (
        <div
          key={l.id}
          data-testid="multi-selection-box"
          className="pointer-events-none absolute"
          style={{
            ...rectStyle(layerRect(l, layout, canvas)),
            transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined,
            outline: `${line}px solid var(--color-accent)`,
          }}
        />
      ))}
      {group.length > 1 && (
        <div
          data-testid="group-box"
          className="absolute"
          style={{
            ...rectStyle(unionRect(group.map((l) => layerRect(l, layout, canvas)))),
            outline: `${line}px dashed var(--color-accent)`,
            outlineOffset: line * 3,
            cursor: group.every((l) => l.locked) ? 'default' : 'move',
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            if (e.shiftKey || e.ctrlKey || e.metaKey) return
            // Another layer inside the box: clicking it selects it, as anywhere else.
            const hit = hitLayer(toDesign(e))
            if (hit && !groupIds.includes(hit.id)) return
            startGroupMove(e, groupIds)
          }}
        />
      )}
      {selected && selected.visible && (
        <SelectionBox
          testId="selection-box"
          rect={layerRect(selected, layout, canvas)}
          rotation={selected.rotation}
          line={line}
          handleSize={handleSize}
          color={overflow[selected.id] ? 'var(--color-warn)' : 'var(--color-accent)'}
          dashed={Boolean(overflow[selected.id])}
          overflow={Boolean(overflow[selected.id])}
          handles={selected.locked ? [] : HANDLES}
          locked={selected.locked}
          onMove={(e) => passThrough(e, selected.id) || startMove(e, selected)}
          onResize={(e, h) => startResize(e, selected, h)}
          onRotate={selected.locked ? undefined : (e) => startRotate(e, selected)}
        />
      )}
    </div>
  )
}

function SelectionBox(props: {
  testId: string
  rect: Rect
  rotation: number
  line: number
  handleSize: number
  color: string
  handles: (Handle & { id: string; cursor: string })[]
  dashed?: boolean
  overflow?: boolean
  locked?: boolean
  onMove: (e: ReactPointerEvent) => void
  onResize: (e: ReactPointerEvent, h: Handle) => void
  onRotate?: (e: ReactPointerEvent) => void
}) {
  const { rect, line, handleSize: hs, color } = props
  return (
    <div
      data-testid={props.testId}
      data-overflow={props.overflow}
      className="absolute"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        transform: props.rotation ? `rotate(${props.rotation}deg)` : undefined,
        outline: `${line}px ${props.dashed ? 'dashed' : 'solid'} ${color}`,
        cursor: props.locked ? 'default' : 'move',
      }}
      onPointerDown={(e) => {
        if (e.button === 0) props.onMove(e)
      }}
    >
      {props.handles.map((h) => (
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
      {props.onRotate && (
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
      )}
    </div>
  )
}

const rectStyle = (r: Rect) => ({ left: r.x, top: r.y, width: r.width, height: r.height })

/** The box around several rects. */
function unionRect(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  const right = Math.max(...rects.map((r) => r.x + r.width))
  const bottom = Math.max(...rects.map((r) => r.y + r.height))
  return { x, y, width: right - x, height: bottom - y }
}
