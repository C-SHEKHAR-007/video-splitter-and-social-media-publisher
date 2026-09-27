import { describe, expect, it } from 'vitest'
import { createImageLayer, createTextLayer } from '@/models/layerFactory'
import { migrateProject, ProjectFormatError } from '@/models/migrate'
import { createEmptyProject, type Project } from '@/models/project'
import { defaultProjectName, parseProjectFile, serializeProject } from '@/services/project/projectFile'

function fullProject(): Project {
  const p = createEmptyProject('Drama: Ep 1')
  p.source = {
    path: '/videos/ep1.mp4',
    width: 1920,
    height: 1080,
    duration: 30,
    fps: { num: 30000, den: 1001 },
    frameCount: 899,
    isVfr: false,
    hasAudio: true,
    videoCodec: 'h264',
    colorSpace: 'bt709',
    colorRange: 'tv',
    hdr: null,
    sizeBytes: 123,
  }
  const asset = {
    id: 'a1',
    name: 'logo.png',
    mime: 'image/png',
    dataUrl: 'data:image/png;base64,AAAA',
    width: 10,
    height: 10,
  }
  p.assets = { a1: asset }
  p.layers = [
    createTextLayer(p.canvas, null, {
      text: 'नया 🔥 {part}',
      stroke: { color: '#000000', width: 4 },
      box: { color: '#FF2D6FCC', padding: 20, radius: 12 },
    }),
    createImageLayer(asset, p.canvas, { kind: 'logo' }),
  ]
  p.canvas.background = { type: 'gradient', from: '#111111', to: '#222222', angle: 45 }
  p.splits = [300, 600]
  p.partMeta = { '300': { name: 'Twist', excluded: true } }
  p.export = { ...p.export, outputDir: '/out', maxPartSeconds: 90, fps: 30 }
  return p
}

describe('project files', () => {
  it('round-trips a full project exactly', () => {
    const p = fullProject()
    expect(parseProjectFile(serializeProject(p))).toEqual(p)
  })

  it('rejects non-project files with a clear message', () => {
    expect(() => parseProjectFile('not json')).toThrow('The file is not valid JSON')
    expect(() => parseProjectFile('{"a":1}')).toThrow('Not a Reel Studio project file')
  })

  it('reports where a damaged file is broken', () => {
    const file = JSON.parse(serializeProject(fullProject()))
    file.project.layers[0].fontSize = -5
    expect(() => parseProjectFile(JSON.stringify(file))).toThrow(/damaged: layers\.0\.fontSize/)
  })

  it('refuses files from a newer version', () => {
    const p = { ...fullProject(), schemaVersion: 3 }
    expect(() => migrateProject(p)).toThrow(ProjectFormatError)
    expect(() => migrateProject(p)).toThrow(/newer Reel Studio/)
  })

  it('repairs split invariants on load', () => {
    const p = fullProject()
    p.splits = [600, 300, 300, 5000]
    expect(migrateProject(JSON.parse(JSON.stringify(p))).splits).toEqual([300, 600])
  })

  it('migrates a v1 file (fixed 9:16 canvas) to the same layout in v2', () => {
    const v1 = JSON.parse(JSON.stringify(fullProject())) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    v1.schemaVersion = 1
    v1.canvas = { width: 1080, height: 1920, background: v1.canvas.background, safeArea: v1.canvas.safeArea }
    v1.videoFrame = { scale: 1, offsetX: 0, offsetY: -130 }
    v1.export = { ...v1.export, resolution: '720x1280' }
    delete v1.export.outputScale
    const p = migrateProject(v1)
    expect(p.schemaVersion).toBe(2)
    expect(p.canvas).toMatchObject({ width: 1080, height: 1920, preset: '9:16', safeAreaEnabled: true })
    // v1 put a 1920×1080 video at y = (1920 − 608)/2 − 130 = 526.
    expect(p.videoFrame).toEqual({ x: 0, y: 526, width: 1080, height: 608 })
    expect(p.export.outputScale).toBeCloseTo(2 / 3)
    expect(p.export).not.toHaveProperty('resolution')
  })

  it('suggests a safe file name', () => {
    expect(defaultProjectName(fullProject())).toBe('Drama_ Ep 1.reelproj')
  })
})
