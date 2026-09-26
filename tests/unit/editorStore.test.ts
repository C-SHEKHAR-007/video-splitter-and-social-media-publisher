import { beforeEach, describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import type { ImageAsset } from '@/models/layer'
import { redo, undo, useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'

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
    const a = createTextLayer(null, { name: 'A' })
    const b = createTextLayer(null, { name: 'B' })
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
    const layer = createImageLayer(asset, null, { kind: 'logo' })
    state().addLayer(layer, asset)
    expect(state().project.assets['a1']).toBeDefined()
    state().removeLayer(layer.id)
    expect(state().project.assets['a1']).toBeUndefined()
  })

  it('records a whole drag as one undo step (fix P4)', () => {
    const layer = createTextLayer(null)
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
    state().addLayer(createTextLayer(null))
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
