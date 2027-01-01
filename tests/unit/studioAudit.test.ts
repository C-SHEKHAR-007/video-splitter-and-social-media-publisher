import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Platform } from '@shared/platform'

// The 1.0.1 Studio audit: one block per fix, against the real stores and a stand-in platform.
const fake = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  writeError: null as string | null,
  finishCopy: null as (() => void) | null,
  finishAudio: null as (() => void) | null,
  levels: new Uint8Array(0),
  frames: 1800,
}))
vi.mock('@/platform', async () => {
  const { createMockPlatform } = await import('@/platform/mockPlatform')
  const { source } = await import('./helpers')
  const overrides: Partial<Platform> = {
    probe: async () => source(1920, 1080, { frameCount: fake.frames, duration: fake.frames / 30 }),
    createWorkspaceProject: async (name) => ({
      dir: `/workspace/projects/${name}`,
      projectPath: `/workspace/projects/${name}/project.reelproj`,
    }),
    copyIntoProject: (dir, path) =>
      new Promise((resolve) => {
        fake.finishCopy = () => resolve({ ok: true, path: `${dir}/source/${path.split('/').pop()}` })
      }),
    audioLevels: () =>
      new Promise((resolve) => {
        fake.finishAudio = () => resolve({ levels: fake.levels, perSecond: 50 })
      }),
    readText: async (path) => fake.files[path]!,
    writeText: async (path, data) => {
      if (fake.writeError) throw new Error(fake.writeError)
      fake.files[path] = data
    },
    appFilePath: async (kind, name) => `/app/${kind}/${name}`,
    deleteAppFile: async () => {},
  }
  return { platform: createMockPlatform(overrides), isElectron: false }
})

import { computeLayout } from '@/layout/computeLayout'
import { layerRect } from '@/layout/anchors'
import { DEFAULT_EXPORT_SETTINGS } from '@/models/export'
import { createTextLayer } from '@/models/layerFactory'
import { createEmptyProject, type Project } from '@/models/project'
import { autoSplit } from '@/services/autoSplit'
import { importVideo } from '@/services/importVideo'
import { computeParts, equalSplitFrames, keepWithinMax, partsForMaxLength } from '@/services/parts'
import { layersOffCanvas } from '@/services/preflightChecks'
import { flushAutosave, startAutosave } from '@/services/project/autosave'
import { newProject, openProject } from '@/services/project/projectActions'
import { parseProjectFile, serializeProject } from '@/services/project/projectFile'
import { IMPORT_BUSY } from '@/services/project/sameProject'
import { keyAnswer } from '@/store/confirmStore'
import { useDocumentStore } from '@/store/documentStore'
import { redo, undo, useEditorStore } from '@/store/editorStore'
import { beginTransaction, commitTransaction } from '@/store/transactions'
import { useUiStore } from '@/store/uiStore'
import { useWorkspaceStore } from '@/store/workspaceStore'
import { source } from './helpers'

const state = () => useEditorStore.getState()
const history = () => useEditorStore.temporal.getState()
const fileOf = (name: string) => `/workspace/projects/${name}/project.reelproj`

/** A saved workspace project with a video, two splits and a named part. */
function saved(name: string, patch: Partial<Project> = {}): string {
  const p: Project = {
    ...createEmptyProject(name),
    source: source(1920, 1080, { path: `/workspace/projects/${name}/source/v.mp4` }),
    splits: [300, 600],
    partMeta: { '300': { name: 'Finale' } },
    ...patch,
  }
  fake.files[fileOf(name)] = serializeProject(p)
  return fileOf(name)
}

beforeEach(() => {
  fake.files = {}
  fake.writeError = null
  fake.finishCopy = null
  fake.finishAudio = null
  fake.frames = 1800
  const p = createEmptyProject()
  state().loadProject(p)
  useDocumentStore.getState().markNew(p)
  useDocumentStore.setState({ saveError: null })
  useWorkspaceStore.setState({ root: '/workspace', copy: null, importing: false })
  useUiStore.setState({ notice: null })
})

describe('a video being copied in', () => {
  const copying = () => vi.waitFor(() => expect(fake.finishCopy).not.toBeNull())

  it('no other project opens meanwhile; the import lands in its own project', async () => {
    const other = saved('Other')
    const before = fake.files[other]
    const job = importVideo('/x/a.mp4')
    await copying()
    const id = state().project.id
    await openProject(other)
    await newProject()
    expect(state().project.id).toBe(id)
    expect(useUiStore.getState().notice?.text).toBe(IMPORT_BUSY)
    expect(await importVideo('/x/b.mp4')).toBe(IMPORT_BUSY)
    fake.finishCopy!()
    expect(await job).toBeNull()
    expect(state().project.source?.path).toBe('/workspace/projects/a/source/a.mp4')
    expect(fake.files[other]).toBe(before)
    // Done: opening works again.
    await openProject(other)
    expect(state().project.name).toBe('Other')
  })

  it('even if the project changed, the video never replaces the other one’s', async () => {
    const job = importVideo('/x/a.mp4')
    await copying()
    const other = parseProjectFile(fake.files[saved('Other')]!)
    state().loadProject(other)
    useDocumentStore.getState().markSaved(fileOf('Other'), other, '/workspace/projects/Other')
    fake.finishCopy!()
    expect(await job).toMatch(/not added/)
    expect(state().project.source?.path).toBe(other.source!.path)
    expect(state().project.splits).toEqual([300, 600])
  })

  it('a project from outside the workspace: nothing else opens while its video is copied', async () => {
    fake.files['/elsewhere/old.reelproj'] = serializeProject({
      ...createEmptyProject('Old'),
      source: source(1920, 1080, { path: '/elsewhere/v.mp4' }),
      splits: [900],
    })
    const other = saved('Other')
    const job = openProject('/elsewhere/old.reelproj')
    await copying()
    await openProject(other)
    fake.finishCopy!()
    await job
    expect(state().project.name).toBe('Old')
    expect(state().project.source?.path).toBe('/workspace/projects/Old/source/v.mp4')
    expect(parseProjectFile(fake.files[other]!).splits).toEqual([300, 600])
  })
})

describe('an empty file name pattern', () => {
  it('projects saved with one open again, with the default', () => {
    for (const filenamePattern of ['', '  ']) {
      const p = createEmptyProject()
      p.export = { ...p.export, filenamePattern }
      expect(parseProjectFile(serializeProject(p)).export.filenamePattern).toBe(
        DEFAULT_EXPORT_SETTINGS.filenamePattern,
      )
    }
  })
})

describe('saving', () => {
  it('a closing window writes the edit autosave was still waiting to write', async () => {
    await openProject(saved('Mine'))
    const stop = startAutosave()
    state().setProjectName('Last edit')
    await flushAutosave()
    stop()
    expect(parseProjectFile(fake.files[fileOf('Mine')]!).name).toBe('Last edit')
  })

  it('a failing save is shown, tried again, and cleared once it works', async () => {
    await openProject(saved('Mine'))
    vi.useFakeTimers()
    const stop = startAutosave()
    try {
      fake.writeError = 'No space left'
      state().setProjectName('Edit')
      await vi.advanceTimersByTimeAsync(2100)
      expect(useDocumentStore.getState().saveError).toBe('No space left')
      expect(useUiStore.getState().notice).toMatchObject({ tone: 'warn' })
      fake.writeError = null
      await vi.advanceTimersByTimeAsync(15_100)
      expect(useDocumentStore.getState().saveError).toBeNull()
      expect(parseProjectFile(fake.files[fileOf('Mine')]!).name).toBe('Edit')
    } finally {
      stop()
      vi.useRealTimers()
    }
  })

  it('saves every 10 s even while changes keep coming', async () => {
    await openProject(saved('Mine'))
    vi.useFakeTimers()
    const stop = startAutosave()
    try {
      for (let i = 0; i < 12; i++) {
        state().setProjectName(`Edit ${i}`)
        await vi.advanceTimersByTimeAsync(1000)
      }
      expect(parseProjectFile(fake.files[fileOf('Mine')]!).name).toMatch(/^Edit/)
    } finally {
      stop()
      vi.useRealTimers()
    }
  })
})

describe('keys while a question is open', () => {
  it('Enter on a button is that button (Cancel cancels); elsewhere it confirms', () => {
    expect(keyAnswer('Enter', true)).toBeNull()
    expect(keyAnswer('Enter', false)).toBe('ok')
    expect(keyAnswer('Escape', true)).toBe('cancel')
    expect(keyAnswer('a', false)).toBeNull()
  })
})

describe('undo while a colour field still has focus', () => {
  it('takes back the colour only, and Redo survives leaving the field', () => {
    const t = createTextLayer({ width: 1080, height: 1920 }, null)
    const layer = () => state().project.layers[0] as typeof t
    state().addLayer(t)
    state().updateLayer(t.id, { x: 500 })
    beginTransaction() // the field takes focus
    state().updateLayer(t.id, { color: '#FF0000' })
    undo()
    expect([layer().x, layer().color]).toEqual([500, t.color])
    commitTransaction() // and loses it
    redo()
    expect([layer().x, layer().color]).toEqual([500, '#FF0000'])
  })

  it('what is changed next in the same field is one more step', () => {
    const t = createTextLayer({ width: 1080, height: 1920 }, null)
    state().addLayer(t)
    beginTransaction()
    state().updateLayer(t.id, { color: '#FF0000' })
    undo()
    const steps = history().pastStates.length
    state().updateLayer(t.id, { color: '#00FF00' })
    state().updateLayer(t.id, { color: '#0000FF' })
    commitTransaction()
    expect(history().pastStates.length).toBe(steps + 1)
  })
})

describe('auto-split', () => {
  /** Loud, with a pause `at` seconds (on the 50-per-second grid). */
  const audio = (seconds: number, pauses: number[]) => {
    const levels = new Uint8Array(seconds * 50).fill(200)
    for (const at of pauses) levels.fill(20, (at - 1) * 50, (at + 1) * 50)
    fake.levels = levels
  }
  const listening = () => vi.waitFor(() => expect(fake.finishAudio).not.toBeNull())

  it('finished after another project was opened: that one keeps its splits', async () => {
    const a = saved('A', { source: source(1920, 1080, { path: '/a-race.mp4' }) })
    await openProject(a)
    audio(60, [])
    const job = autoSplit({ mode: 'every', value: 20, quietWindow: 5 })
    await listening()
    await openProject(saved('B'))
    fake.finishAudio!()
    expect(await job).toBeNull()
    expect(state().project.splits).toEqual([300, 600])
  })

  it('splits are never outside the video', () => {
    state().setSource(source(1920, 1080, { frameCount: 900 }))
    state().setSplits([0, 300, 900, 1800])
    expect(state().project.splits).toEqual([300])
  })

  it('"at most N seconds" holds after cuts moved to pauses', async () => {
    // 540 s in parts of at most 180 s: both cuts have a pause just before them.
    const long = source(1920, 1080, { path: '/long.mp4', duration: 540, frameCount: 540 * 30 })
    fake.frames = long.frameCount
    await openProject(saved('Long', { source: long, splits: [], partMeta: {} }))
    audio(540, [170, 350])
    const job = autoSplit({ mode: 'max', value: 180, quietWindow: 20 })
    await listening()
    fake.finishAudio!()
    expect(await job).toMatchObject({ parts: 3, tooLong: 0 })
    const parts = computeParts(state().project.splits, long.frameCount, long.fps, {})
    expect(Math.max(...parts.map((p) => p.duration))).toBeLessThanOrEqual(180)
  })

  it('putting one cut back checks its neighbours again', () => {
    expect(keepWithinMax([180, 360], [170, 350], 540, 180)).toEqual([180, 360])
  })

  it('rounding never makes a part longer than the limit, at any frame rate', () => {
    for (const fps of [
      { num: 24000, den: 1001 },
      { num: 30000, den: 1001 },
      { num: 60000, den: 1001 },
      { num: 30, den: 1 },
    ])
      for (let frames = 5000; frames < 40_000; frames += 777) {
        const splits = equalSplitFrames(frames, partsForMaxLength(frames, fps, 90))
        for (const p of computeParts(splits, frames, fps, {}))
          expect(p.duration).toBeLessThanOrEqual(90 + 1e-6)
      }
  })
})

describe('changing the canvas size', () => {
  const rects = () => {
    const p = state().project
    const layout = computeLayout(p, p.canvas.width, p.canvas.height)
    return p.layers.map((l) => layerRect(l, layout, p.canvas))
  }
  const text = (over: Parameters<typeof createTextLayer>[2]) =>
    createTextLayer({ width: 1080, height: 1920 }, null, over)

  it('layers keep their relative place, inside the canvas, in the same undo step', () => {
    state().setSource(source(1920, 1080))
    state().setCanvasSize('9:16')
    state().addLayer(text({ x: 140, y: 1600, width: 800, height: 120, fontSize: 60 }))
    const before = state().project.layers
    const steps = history().pastStates.length
    state().setCanvasSize('16:9')
    expect(history().pastStates.length).toBe(steps + 1)
    const [r] = rects()
    expect(r!.x + r!.width / 2).toBe(960) // still centred
    expect(r!.y + r!.height).toBeLessThanOrEqual(1080)
    expect(state().project.layers[0]).toMatchObject({ width: 800, fontSize: 60 })
    // Trying shapes doesn't shrink the design.
    state().setCanvasSize('1:1')
    state().setCanvasSize('9:16')
    expect(rects()[0]).toMatchObject({ x: 140, width: 800, height: 120 })
    undo()
    undo()
    undo()
    expect(state().project.layers).toEqual(before)
  })

  it('a layer anchored to the video stays anchored', () => {
    state().setSource(source(1920, 1080))
    state().setCanvasSize('9:16')
    state().addLayer(text({ anchor: 'bottom-zone', x: 160, y: 100, width: 760, height: 200 }))
    state().setCanvasSize('4:5')
    expect(state().project.layers[0]!.anchor).toBe('bottom-zone')
    const [r] = rects()
    expect(r!.x).toBe(160)
    expect(r!.y + r!.height).toBeLessThanOrEqual(1350)
    expect(layersOffCanvas(state().project)).toEqual([])
  })

  it('a design made before the video follows the size it brings', () => {
    state().addLayer(text({ x: 1500, y: 900, width: 300, height: 100 }))
    state().setSource(source(1080, 1920))
    expect(layersOffCanvas(state().project)).toEqual([])
    expect(rects()[0]!.x + rects()[0]!.width).toBeLessThanOrEqual(1080)
  })

  it('the export check names layers outside the canvas', () => {
    state().setSource(source(1920, 1080))
    const at = (name: string, x: number, rotation = 0) =>
      state().addLayer(text({ name, x, y: 400, width: 300, height: 20, rotation }))
    at('In', 100)
    at('Out', 1920)
    at('Half', 1800)
    at('Turned away', 1800, 90) // its ends leave the edge, and so does its middle
    expect(layersOffCanvas(state().project)).toEqual(['Out', 'Turned away'])
  })
})
