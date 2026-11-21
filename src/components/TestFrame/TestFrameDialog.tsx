import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useEscape } from '@/hooks/useEscape'
import { computeLayout } from '@/layout/computeLayout'
import { platform } from '@/platform'
import { ensureFonts } from '@/render/fonts'
import { loadAssets } from '@/render/images'
import { drawBackground, drawLayers } from '@/render/overlayRenderer'
import { rasterizeFrame } from '@/render/rasterize'
import { outputSize, tokensFor } from '@/services/exportService'
import { computeParts, includedCount, partAt } from '@/services/parts'
import { player } from '@/services/player'
import { useEditorStore } from '@/store/editorStore'
import { usePlaybackStore } from '@/store/playbackStore'
import { compareFrames, type CompareResult } from './compare'

type View = 'side' | 'diff'

/**
 * WYSIWYG check (PLAN §7.5): the preview composite at the export size next to one frame rendered through
 * the real export pipeline, with a pixel difference view.
 */
export function TestFrameDialog({ onClose }: { onClose: () => void }) {
  const previewRef = useRef<HTMLCanvasElement>(null)
  const exportRef = useRef<HTMLCanvasElement>(null)
  const diffRef = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'working' | 'done' | 'error'>('working')
  useEscape(onClose)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [view, setView] = useState<View>('side')
  const [size] = useState(() => outputSize(useEditorStore.getState().project))

  useEffect(() => {
    let live = true
    const run = async () => {
      const project = structuredClone(useEditorStore.getState().project)
      const source = project.source
      const video = document.querySelector<HTMLVideoElement>('[data-testid=preview-video]')
      if (!source || !video) throw new Error('Import a video first')
      player.pause()
      const frame = usePlaybackStore.getState().currentFrame
      const parts = computeParts(project.splits, source.frameCount, source.fps, project.partMeta)
      const part = partAt(parts, frame)!
      const tokens = tokensFor(project, part, includedCount(parts))
      const { width, height } = size
      const outLayout = computeLayout(project, width, height)!
      const designLayout = computeLayout(project, project.canvas.width, project.canvas.height)!

      // Preview composite at the export size: the same recipe the stage uses.
      while (video.seeking || video.readyState < 2) await new Promise((r) => setTimeout(r, 20))
      await ensureFonts(project, [tokens])
      const images = await loadAssets(project.assets)
      const input = { project, designLayout, images, tokens, scale: width / project.canvas.width }
      const pc = previewRef.current!.getContext('2d', { willReadFrequently: true })!
      drawBackground(pc, input)
      pc.setTransform(1, 0, 0, 1, 0, 0)
      pc.drawImage(video, outLayout.video.x, outLayout.video.y, outLayout.video.width, outLayout.video.height)
      drawLayers(pc, input)

      // The same frame through ffmpeg.
      const { png } = await rasterizeFrame(project, tokens, width, height)
      const url = await platform.renderTestFrame({
        sourcePath: source.path,
        frame,
        output: { width, height },
        videoRect: outLayout.video,
        png,
      })
      const img = new Image()
      img.src = url
      await img.decode()
      if (!live) return
      const ec = exportRef.current!.getContext('2d', { willReadFrequently: true })!
      ec.drawImage(img, 0, 0)

      const cmp = compareFrames(
        pc.getImageData(0, 0, width, height),
        ec.getImageData(0, 0, width, height),
        outLayout.video,
      )
      diffRef.current!.getContext('2d')!.putImageData(cmp.diff, 0, 0)
      setResult(cmp)
      setStatus('done')
    }
    run().catch((err) => {
      if (!live) return
      setError(err instanceof Error ? err.message : String(err))
      setStatus('error')
    })
    return () => {
      live = false
    }
  }, [size])

  const canvasClass = 'h-full w-auto rounded border border-line bg-black'
  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-scrim/70 p-6 backdrop-blur-sm"
      data-testid="test-frame-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Test frame"
      data-status={status}
    >
      <div className="flex h-full max-h-[900px] w-full max-w-[1100px] animate-dialog-in flex-col rounded-xl border border-line/80 bg-panel shadow-2xl shadow-shade/60">
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
          <h2 className="font-semibold">Test frame</h2>
          <span className="text-faint">
            Preview (left) vs. the real export pipeline (right), at {size.width}×{size.height}
          </span>
          <div className="ml-auto flex rounded-md border border-line bg-app p-0.5">
            {(['side', 'diff'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                className={`h-6 rounded px-2 text-[12px] ${view === v ? 'bg-raised text-fg' : 'text-muted'}`}
                onClick={() => setView(v)}
              >
                {v === 'side' ? 'Side by side' : 'Difference ×4'}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Close" className="text-muted hover:text-fg" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center gap-4 p-4">
          <canvas
            ref={previewRef}
            width={size.width}
            height={size.height}
            className={canvasClass}
            style={{ display: view === 'side' ? undefined : 'none' }}
          />
          <canvas
            ref={exportRef}
            width={size.width}
            height={size.height}
            className={canvasClass}
            style={{ display: view === 'side' ? undefined : 'none' }}
          />
          <canvas
            ref={diffRef}
            width={size.width}
            height={size.height}
            className={canvasClass}
            style={{ display: view === 'diff' ? undefined : 'none' }}
          />
        </div>
        <div
          className="border-t border-line px-4 py-2.5"
          data-testid="test-frame-metrics"
          data-overlay-mean={result?.overlayMeanDiff}
          data-overlay-match={result?.overlayMatch}
          data-video-mean={result?.videoMeanDiff}
          data-video-match={result?.videoMatch}
        >
          {status === 'working' && <span className="text-muted">Rendering one frame through ffmpeg…</span>}
          {status === 'error' && <span className="text-warn">{error}</span>}
          {result && (
            <span className={result.overlayMatch > 0.995 ? 'text-fg' : 'text-warn'}>
              Overlay area: {(result.overlayMatch * 100).toFixed(2)}% of pixels within ±24 (mean difference{' '}
              {result.overlayMeanDiff.toFixed(2)}) · Video area: {(result.videoMatch * 100).toFixed(2)}% (mean{' '}
              {result.videoMeanDiff.toFixed(2)})
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
