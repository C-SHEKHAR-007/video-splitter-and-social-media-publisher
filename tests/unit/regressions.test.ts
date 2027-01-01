import { beforeEach, describe, expect, it } from 'vitest'
import { buildFfmpegArgs, type RenderJobInput } from '../../electron/engine/ffmpegArgs'
import { outputSize } from '@/layout/computeLayout'
import { normalizeCanvasSize } from '@/models/canvasPresets'
import { MAX_CANVAS } from '@/models/geometry'
import { DEFAULT_EXPORT_SETTINGS } from '@/models/export'
import { planJobs } from '@/services/planJobs'
import { truncateBytes } from '@shared/text'
import { formatFilename, MAX_STEM_BYTES, uniqueFilenames } from '@/services/filename'
import { estimateBytes, videoOffCanvas } from '@/services/preflightChecks'
import { useEditorStore } from '@/store/editorStore'
import { beginTransaction, discardTransaction } from '@/store/transactions'
import { projectWith, source } from './helpers'

/** One test per bug fixed in the 0.4.0 review round. */
describe('review fixes', () => {
  it('fades audio out at the real end of a 29.97 → 30 fps part', () => {
    const job: RenderJobInput = {
      source: {
        path: '/v.mp4',
        fps: { num: 30000, den: 1001 },
        height: 1080,
        colorSpace: 'bt709',
        hasAudio: true,
      },
      startFrame: 0,
      endFrame: 300,
      output: { width: 1080, height: 1920, fps: { num: 30, den: 1 } },
      videoRect: { x: 0, y: 0, width: 1080, height: 1920 },
      framePngPath: '/f.png',
      outputPath: '/o.mp4',
      quality: 'fast',
      includeAudio: true,
      audioFades: true,
    }
    const graph = buildFfmpegArgs(job)[buildFfmpegArgs(job).indexOf('-filter_complex') + 1]
    // 300 output frames at 30 fps = exactly 10 s; the fade must finish there, not at 10.01 s.
    expect(graph).toContain('atrim=end=10,afade=t=in:d=0.01,afade=t=out:st=9.99:d=0.01')
  })

  it('names a retried subset exactly as in the full export', () => {
    const p = projectWith(source(1920, 1080), undefined, { splits: [600, 1200] })
    const all = planJobs(p).map((j) => j.fileName)
    expect(planJobs(p, [2]).map((j) => j.fileName)).toEqual([all[2]])
  })

  it('keeps file names under the 255-byte limit for long non-Latin names', () => {
    const name = 'हिंदी नाटक '.repeat(40)
    const file = formatFilename('{name}_part_{n:02}', { name, n: 1, total: 2, part: 'Part 1' })
    expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(255)
    expect(new TextEncoder().encode(truncateBytes(name, MAX_STEM_BYTES)).length).toBeLessThanOrEqual(
      MAX_STEM_BYTES,
    )
  })

  it('never reuses a name a suffix already produced', () => {
    expect(uniqueFilenames(['a.mp4', 'a (2).mp4', 'a.mp4'])).toEqual(['a.mp4', 'a (2).mp4', 'a (3).mp4'])
  })

  it('shrinks oversized canvases proportionally', () => {
    const s = normalizeCanvasSize({ width: 5312, height: 2988 })
    expect(s.width).toBe(MAX_CANVAS)
    expect(Math.abs(s.width / s.height - 5312 / 2988)).toBeLessThan(0.01)
  })

  it('keeps the canvas aspect when scaling the output', () => {
    const size = outputSize({
      canvas: { ...projectWith(source(1920, 1080)).canvas, width: 1080, height: 1350 },
      export: { ...DEFAULT_EXPORT_SETTINGS, outputScale: 0.5 },
    })
    expect(size).toEqual({ width: 540, height: 676 })
  })

  it('counts a 60 fps source as 60 fps in the disk estimate', () => {
    const c = { width: 1080, height: 1920 }
    expect(estimateBytes(DEFAULT_EXPORT_SETTINGS, 60, c, 60)).toBeGreaterThan(
      estimateBytes(DEFAULT_EXPORT_SETTINGS, 60, c, 30),
    )
  })

  it('flags a video dragged fully off the canvas', () => {
    const p = projectWith(source(1920, 1080))
    expect(videoOffCanvas(p)).toBe(false)
    expect(videoOffCanvas({ ...p, videoFrame: { ...p.videoFrame, x: p.canvas.width } })).toBe(true)
  })

  describe('undo', () => {
    beforeEach(() => {
      useEditorStore.getState().loadProject(projectWith(source(1920, 1080)))
      useEditorStore.temporal.getState().clear()
    })

    it('removing a split that does not exist adds no undo step', () => {
      useEditorStore.getState().removeSplit(42)
      expect(useEditorStore.temporal.getState().pastStates).toHaveLength(0)
    })

    it('a discarded transaction leaves history working', () => {
      beginTransaction()
      discardTransaction()
      useEditorStore.getState().addSplit(900)
      expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1)
    })
  })
})
