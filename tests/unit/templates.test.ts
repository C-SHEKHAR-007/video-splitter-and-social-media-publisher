import { describe, expect, it } from 'vitest'
import { layerRect } from '@/layout/anchors'
import { computeLayout } from '@/layout/computeLayout'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import { fitVideo } from '@/layout/videoFit'
import { createEmptyProject, type Project } from '@/models/project'
import { BUILT_IN_TEMPLATES } from '@/services/templates/builtins'
import { safeAreaIntrusions } from '@/services/preflightChecks'
import { parseTemplate, templateFromProject } from '@/services/templates/templateData'
import { redo, undo, useEditorStore } from '@/store/editorStore'

function withSource(width: number, height: number): Project {
  return {
    ...createEmptyProject('Series'),
    source: {
      path: '/v.mp4',
      width,
      height,
      duration: 60,
      fps: { num: 30, den: 1 },
      frameCount: 1800,
      isVfr: false,
      hasAudio: true,
      videoCodec: 'h264',
      colorSpace: 'bt709',
      colorRange: 'tv',
      hdr: null,
      sizeBytes: 1,
    },
  }
}

describe('built-in templates', () => {
  for (const [w, h, label] of [
    [1920, 1080, '16:9'],
    [640, 480, '4:3'],
    [2560, 1080, '21:9'],
  ] as const) {
    it(`keep every layer inside the safe area and its zone for ${label} video`, () => {
      for (const t of BUILT_IN_TEMPLATES) {
        const base = withSource(w, h)
        const p = {
          ...base,
          canvas: t.canvas,
          videoFrame: t.videoFrame ?? fitVideo(base.source!, t.canvas, 'fit'),
          layers: t.layers,
          assets: t.assets,
        }
        expect(safeAreaIntrusions(p), `${t.name} ${label}`).toEqual([])
        const layout = computeLayout(p, 1080, 1920)!
        for (const layer of t.layers) {
          const r = layerRect(layer, layout, t.canvas)
          const zone = layer.anchor === 'top-zone' ? layout.zones.top : layout.zones.bottom
          expect(r.y, `${t.name}/${layer.name} ${label}`).toBeGreaterThanOrEqual(zone.y)
          expect(r.y + r.height, `${t.name}/${layer.name} ${label}`).toBeLessThanOrEqual(zone.y + zone.height)
        }
      }
    })
  }

  it('are valid templates', () => {
    for (const t of BUILT_IN_TEMPLATES) expect(parseTemplate(JSON.stringify(t))).toEqual(t)
  })
})

describe('user templates', () => {
  it('capture the design without the video, splits or unused assets', () => {
    const p = withSource(1920, 1080)
    const used = {
      id: 'used',
      name: 'l.png',
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,AA',
      width: 4,
      height: 4,
    }
    const unused = { ...used, id: 'unused' }
    p.assets = { used, unused }
    p.layers = [createTextLayer(p.canvas, null, { text: 'Hi' }), createImageLayer(used, p.canvas)]
    p.splits = [300]
    const t = templateFromProject(p, '  My look ')
    expect(t.name).toBe('My look')
    expect(Object.keys(t.assets)).toEqual(['used'])
    expect(t).not.toHaveProperty('source')
    expect(t).not.toHaveProperty('splits')
    expect(parseTemplate(JSON.stringify(t))).toEqual(t)
  })

  it('apply as one undoable step, keeping video and splits', () => {
    const store = useEditorStore.getState()
    store.loadProject({
      ...withSource(1920, 1080),
      splits: [300],
      layers: [createTextLayer({ width: 1920, height: 1080 }, null, { text: 'old' })],
    })
    const drama = BUILT_IN_TEMPLATES.find((t) => t.name === 'Drama')!
    useEditorStore.getState().applyTemplate(drama)
    const after = useEditorStore.getState().project
    expect(after.layers.map((l) => l.name)).toEqual(['Tag', 'Title', 'Part'])
    expect(after.layers.every((l, i) => l.id !== drama.layers[i]!.id)).toBe(true)
    expect(after.splits).toEqual([300])
    expect(after.canvas.background.type).toBe('gradient')
    // Drama is a 9:16 design: the canvas becomes 1080×1920 and the video is fitted into it.
    expect(after.canvas).toMatchObject({ width: 1080, height: 1920, preset: '9:16', safeAreaEnabled: true })
    expect(after.videoFrame).toEqual({ x: 0, y: 656, width: 1080, height: 608 })
    undo()
    expect(useEditorStore.getState().project.layers.map((l) => l.type === 'text' && l.text)).toEqual(['old'])
    expect(useEditorStore.getState().project.canvas.width).toBe(1920)
    redo()
    expect(useEditorStore.getState().project.layers).toHaveLength(3)
  })

  it('upgrade v1 template files (always 9:16) on load', () => {
    const drama = BUILT_IN_TEMPLATES[0]!
    const v1 = {
      ...drama,
      schemaVersion: 1,
      canvas: {
        width: 1080,
        height: 1920,
        background: drama.canvas.background,
        safeArea: drama.canvas.safeArea,
      },
      videoFrame: { scale: 1, offsetX: 0, offsetY: 0 },
    }
    expect(parseTemplate(JSON.stringify(v1))).toMatchObject({
      schemaVersion: 2,
      videoFrame: null,
      canvas: { preset: '9:16', safeAreaEnabled: true },
    })
  })

  it('reject invalid files', () => {
    expect(() => parseTemplate('{"format":"x"}')).toThrow('Not a valid Reel Studio template')
  })
})
