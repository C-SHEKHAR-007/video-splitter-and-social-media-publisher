import { beforeEach, describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import type { ImageAsset, TextLayer } from '@/models/layer'
import { adaptLayers, type LayerClip } from '@/services/layerClipboard'
import { BUILT_IN_STYLES, lookOf, stylePatch } from '@/services/textStyleLook'
import { redo, undo, useEditorStore } from '@/store/editorStore'
import { layersSelection, selectedLayerIds, toggleLayer, useUiStore } from '@/store/uiStore'
import { templateFromProject } from '@/services/templates/templateData'
import { source } from './helpers'

// Studio power tools (PLAN rev 22): several layers selected, copy/paste between canvases, text styles.
const C = { width: 1080, height: 1920 }
const state = () => useEditorStore.getState()
const asset: ImageAsset = {
  id: 'a1',
  name: 'logo.png',
  mime: 'image/png',
  dataUrl: 'data:,',
  width: 400,
  height: 200,
}

describe('selection of several layers', () => {
  it('one is a layer, two or more are layers; Shift+click adds and takes out', () => {
    expect(layersSelection([])).toEqual({ kind: 'none' })
    expect(layersSelection(['a', 'a'])).toEqual({ kind: 'layer', id: 'a' })
    let sel = toggleLayer({ kind: 'layer', id: 'a' }, 'b')
    expect(sel).toEqual({ kind: 'layers', ids: ['a', 'b'] })
    sel = toggleLayer(sel, 'a')
    expect(sel).toEqual({ kind: 'layer', id: 'b' })
    expect(selectedLayerIds(toggleLayer(sel, 'b'))).toEqual([])
    expect(selectedLayerIds({ kind: 'video' })).toEqual([])
  })
})

describe('layers together', () => {
  beforeEach(() => {
    state().newProject()
    useEditorStore.temporal.getState().clear()
  })

  it('move, duplicate and delete several in one undo step each; locked ones stay', () => {
    const a = createTextLayer(C, null, { x: 10, y: 10 })
    const b = createTextLayer(C, null, { x: 100, y: 100, locked: true })
    const c = createImageLayer(asset, C)
    state().addLayer(a)
    state().addLayer(b)
    state().addLayer(c, asset)
    state().moveLayersBy([a.id, b.id], 5, -3)
    expect(
      state()
        .project.layers.map((l) => [l.x, l.y])
        .slice(0, 2),
    ).toEqual([
      [15, 7],
      [100, 100],
    ])
    undo()
    expect(state().project.layers[0]!.x).toBe(10)
    const copies = state().duplicateLayers([a.id, c.id])
    expect(copies).toHaveLength(2)
    // Each copy right above its original.
    expect(state().project.layers.map((l) => l.id)).toEqual([a.id, copies[0], b.id, c.id, copies[1]])
    state().removeLayers([a.id, ...copies])
    expect(state().project.layers.map((l) => l.id)).toEqual([b.id, c.id])
    // The image is still used by c, so its asset stays.
    expect(state().project.assets['a1']).toBeDefined()
    undo()
    expect(state().project.layers).toHaveLength(5)
  })

  it('paste adds the images layers need, with new ids', () => {
    const img = createImageLayer(asset, C)
    const ids = state().pasteLayers([img], [asset])
    expect(ids[0]).not.toBe(img.id)
    expect(state().project.assets['a1']).toEqual(asset)
  })
})

describe('copy and paste between canvases', () => {
  const text = (over: Partial<TextLayer> = {}): TextLayer => ({
    ...createTextLayer(C, null),
    anchor: 'canvas',
    x: 140,
    y: 1600,
    width: 800,
    height: 120,
    fontSize: 60,
    stroke: { color: '#000000', width: 6 },
    ...over,
  })
  const clipOf = (layers: TextLayer[]): LayerClip => ({
    layers,
    rects: layers.map((l) => ({ x: l.x, y: l.y, width: l.width, height: l.height })),
    canvas: C,
    assets: [],
  })

  it('same size: same place, stepped when pasted over the original, kept inside', () => {
    const [same] = adaptLayers(clipOf([text()]), C, null)
    expect([same!.x, same!.y]).toEqual([140, 1600])
    const [stepped] = adaptLayers(clipOf([text()]), C, null, 48)
    expect([stepped!.x, stepped!.y]).toEqual([188, 1648])
    const [edge] = adaptLayers(clipOf([text({ x: 900, y: 1850 })]), C, null, 24)
    expect([edge!.x + edge!.width, edge!.y + edge!.height]).toEqual([1080, 1920])
  })

  it('another size: same relative place, sizes and outline scaled, inside the canvas', () => {
    const [wide] = adaptLayers(clipOf([text()]), { width: 1920, height: 1080 }, null)
    // Scale = min(1920/1080, 1080/1920) = 0.5625; centre kept relative.
    expect(wide!.width).toBe(450)
    expect((wide as TextLayer).fontSize).toBe(34)
    expect((wide as TextLayer).stroke?.width).toBeCloseTo(3.375)
    expect(wide!.x + wide!.width / 2).toBeCloseTo(960, 0)
    expect(wide!.y + wide!.height).toBeLessThanOrEqual(1080)
    expect(wide!.anchor).toBe('canvas')
  })
})

describe('text styles', () => {
  it('a look saved on one canvas scales to another; parts that are off stay off', () => {
    const layer = {
      ...createTextLayer(C, null),
      fontSize: 80,
      stroke: { color: '#000', width: 8 },
    } as TextLayer
    delete layer.shadow
    const look = lookOf(layer)
    expect(look.stroke).toEqual({ color: '#000', width: 8 })
    expect('shadow' in look).toBe(false)
    const style = { id: 's', name: 'Mine', canvasHeight: 1920, look }
    const patch = stylePatch(style, 1080)
    expect(patch.fontSize).toBe(45)
    expect(patch.stroke?.width).toBeCloseTo(4.5)
    expect(patch.shadow).toBeUndefined()
    // The built-ins are complete looks.
    for (const s of BUILT_IN_STYLES) expect(stylePatch(s, 1920).fontSize).toBe(s.look.fontSize)
  })
})

describe('audit fixes (Studio)', () => {
  beforeEach(() => {
    state().newProject()
    useEditorStore.temporal.getState().clear()
    useUiStore.getState().select({ kind: 'none' })
  })

  it('the selection follows undo: Delete on a layer that is gone adds no step and keeps Redo', () => {
    const t = createTextLayer(C, null)
    state().addLayer(t)
    useUiStore.getState().select({ kind: 'layer', id: t.id })
    undo()
    expect(useUiStore.getState().selection).toEqual({ kind: 'none' })
    const past = useEditorStore.temporal.getState().pastStates.length
    state().removeLayers([t.id])
    expect(useEditorStore.temporal.getState().pastStates.length).toBe(past)
    redo()
    expect(state().project.layers.map((l) => l.id)).toEqual([t.id])
  })

  it('a template from a landscape "Original" canvas fits a portrait video', () => {
    state().setSource(source(1920, 1080))
    state().setCanvasSize('original')
    state().addLayer(
      createTextLayer({ width: 1920, height: 1080 }, null, {
        anchor: 'canvas',
        x: 1600,
        y: 900,
        width: 300,
        height: 120,
      }),
    )
    const tpl = templateFromProject(state().project, 'Wide')
    state().newProject()
    state().setSource(source(1080, 1920))
    state().applyTemplate(tpl)
    const p = state().project
    expect([p.canvas.width, p.canvas.height]).toEqual([1080, 1920])
    for (const l of p.layers) {
      expect(l.x).toBeGreaterThanOrEqual(0)
      expect(l.x + l.width).toBeLessThanOrEqual(1080)
      expect(l.y + l.height).toBeLessThanOrEqual(1920)
    }
    expect(p.videoFrame.width).toBeLessThanOrEqual(1080)
  })
})
