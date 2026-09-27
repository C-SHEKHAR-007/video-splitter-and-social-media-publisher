import { beforeEach, describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import type { ImageAsset } from '@/models/layer'
import { redo, undo, useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'

const C = { width: 1080, height: 1920 }
const state = () => useEditorStore.getState()
const history = () => useEditorStore.temporal.getState()
const asset: ImageAsset = {
  id: 'a1',
  name: 'logo.png',
  mime: 'image/png',
  dataUrl: 'data:,',
  width: 400,
  height: 200,
}

describe('editorStore', () => {
  beforeEach(() => {
    state().newProject()
    history().clear()
  })

  it('undoes and redoes project changes', () => {
    state().setProjectName('A')
    state().setProjectName('B')
    undo()
    expect(state().project.name).toBe('A')
    redo()
    expect(state().project.name).toBe('B')
  })

  it('adds, updates, reorders, duplicates and removes layers', () => {
    const a = createTextLayer(C, null, { name: 'A' })
    const b = createTextLayer(C, null, { name: 'B' })
    state().addLayer(a)
    state().addLayer(b)
    state().updateLayer(a.id, { text: 'Hello' })
    expect(state().project.layers[0]).toMatchObject({ name: 'A', text: 'Hello' })

    state().moveLayer(a.id, 1)
    expect(state().project.layers.map((l) => l.name)).toEqual(['B', 'A'])

    const copyId = state().duplicateLayer(b.id)!
    expect(state().project.layers.map((l) => l.name)).toEqual(['B', 'B copy', 'A'])
    expect(state().project.layers[1]).toMatchObject({ id: copyId, x: b.x + 24 })

    state().removeLayer(a.id)
    expect(state().project.layers.map((l) => l.name)).toEqual(['B', 'B copy'])
  })

  it('removes an image asset when its last layer is deleted', () => {
    const layer = createImageLayer(asset, C, { kind: 'logo' })
    state().addLayer(layer, asset)
    expect(state().project.assets['a1']).toBeDefined()
    state().removeLayer(layer.id)
    expect(state().project.assets['a1']).toBeUndefined()
  })

  it('records a whole drag as one undo step (fix P4)', () => {
    const layer = createTextLayer(C, null)
    state().addLayer(layer)
    const steps = history().pastStates.length

    beginTransaction()
    for (let i = 1; i <= 30; i++) state().updateLayer(layer.id, { x: layer.x + i })
    commitTransaction()

    expect(history().pastStates.length).toBe(steps + 1)
    expect(state().project.layers[0]!.x).toBe(layer.x + 30)
    undo()
    expect(state().project.layers[0]!.x).toBe(layer.x)
    redo()
    expect(state().project.layers[0]!.x).toBe(layer.x + 30)
  })

  it('does not record an empty transaction', () => {
    state().addLayer(createTextLayer(C, null))
    const steps = history().pastStates.length
    beginTransaction()
    commitTransaction()
    expect(history().pastStates.length).toBe(steps)
  })

  it('does not record a no-op change', () => {
    state().setProjectName('Same')
    const steps = history().pastStates.length
    state().updateLayer('missing', { x: 1 })
    expect(history().pastStates.length).toBe(steps)
  })
})

describe('editorStore splits', () => {
  const source = {
    path: '/v.mp4',
    width: 1920,
    height: 1080,
    duration: 10,
    fps: { num: 30, den: 1 },
    frameCount: 300,
    isVfr: false,
    hasAudio: true,
    videoCodec: 'h264',
    colorSpace: 'bt709' as const,
    colorRange: 'tv' as const,
    hdr: null,
    sizeBytes: 1,
  }

  beforeEach(() => {
    state().newProject()
    state().setSource(source)
    history().clear()
  })

  it('adds splits in order and rejects invalid ones', () => {
    expect(state().addSplit(200).ok).toBe(true)
    expect(state().addSplit(100).ok).toBe(true)
    expect(state().addSplit(110).ok).toBe(false)
    expect(state().addSplit(290).ok).toBe(false)
    expect(state().project.splits).toEqual([100, 200])
  })

  it('moves a split within its neighbours and carries its part name', () => {
    state().setSplits([100, 200])
    state().setPartMeta(200, { name: 'Finale' })
    expect(state().moveSplit(200, 250)).toBe(250)
    expect(state().project.partMeta).toEqual({ '250': { name: 'Finale' } })
    expect(state().moveSplit(250, 105)).toBe(130) // clamped: part 2 must stay ≥ 30 frames
    expect(state().project.splits).toEqual([100, 130])
  })

  it('removing a split drops the merged part’s metadata', () => {
    state().setSplits([100, 200])
    state().setPartMeta(100, { excluded: true })
    state().removeSplit(100)
    expect(state().project.splits).toEqual([200])
    expect(state().project.partMeta).toEqual({})
  })

  it('replacing the source clears splits and part metadata', () => {
    state().setSplits([100])
    state().setPartMeta(100, { name: 'x' })
    state().setSource({ ...source, path: '/other.mp4' })
    expect(state().project.splits).toEqual([])
    expect(state().project.partMeta).toEqual({})
  })

  it('split edits are undoable', () => {
    state().addSplit(150)
    undo()
    expect(state().project.splits).toEqual([])
  })
})

describe('editorStore canvas and video', () => {
  const hd = {
    path: '/v.mp4',
    width: 1920,
    height: 1080,
    duration: 10,
    fps: { num: 30, den: 1 },
    frameCount: 300,
    isVfr: false,
    hasAudio: true,
    videoCodec: 'h264',
    colorSpace: 'bt709' as const,
    colorRange: 'tv' as const,
    hdr: null,
    sizeBytes: 1,
  }

  beforeEach(() => {
    state().newProject()
    history().clear()
  })

  it('an Original canvas adopts the imported video size and the video fills it', () => {
    state().setSource(hd)
    expect(state().project.canvas).toMatchObject({ width: 1920, height: 1080, preset: 'original' })
    expect(state().project.videoFrame).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    state().setSource({ ...hd, width: 1280, height: 720 })
    expect(state().project.canvas).toMatchObject({ width: 1280, height: 720 })
  })

  it('a preset canvas keeps its size on import and fits the video inside', () => {
    state().setCanvasSize('9:16')
    state().setSource(hd)
    expect(state().project.canvas).toMatchObject({ width: 1080, height: 1920, preset: '9:16' })
    expect(state().project.videoFrame).toEqual({ x: 0, y: 656, width: 1080, height: 608 })
  })

  it('changing the canvas re-fits the video; custom sizes are made even', () => {
    state().setSource(hd)
    state().setCanvasSize('custom', { width: 1001, height: 1001 })
    expect(state().project.canvas).toMatchObject({ width: 1002, height: 1002, preset: 'custom' })
    expect(state().project.videoFrame).toEqual({ x: 0, y: 219, width: 1002, height: 564 })
  })

  it('fit modes place the video', () => {
    state().setCanvasSize('1:1')
    state().setSource(hd)
    state().fitVideoFrame('fill')
    expect(state().project.videoFrame).toEqual({ x: -420, y: 0, width: 1920, height: 1080 })
    state().fitVideoFrame('fit')
    expect(state().project.videoFrame).toEqual({ x: 0, y: 236, width: 1080, height: 608 })
  })

  it('moving the video and changing the canvas are undoable', () => {
    state().setSource(hd)
    state().setVideoFrame({ x: 50 })
    state().setCanvasSize('9:16')
    undo()
    expect(state().project.canvas.width).toBe(1920)
    expect(state().project.videoFrame.x).toBe(50)
    undo()
    expect(state().project.videoFrame.x).toBe(0)
  })

  it('the safe-area guide is off by default and can be turned on', () => {
    expect(state().project.canvas.safeAreaEnabled).toBe(false)
    state().setSafeAreaEnabled(true)
    expect(state().project.canvas.safeAreaEnabled).toBe(true)
  })
})
