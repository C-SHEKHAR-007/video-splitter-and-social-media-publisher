import { useState } from 'react'
import type { SpikeResult } from '@shared/dev'
import { computeLayout } from '@/layout/computeLayout'
import { platform } from '@/platform'
import { useEditorStore } from '@/store/editorStore'
import { Button } from '../ui/Button'
import { PanelSection } from '../ui/Panel'
import { renderSpikeFrame } from './spikeFrame'
import { spikeRange } from './spikeRange'

/** Dev-only: proves Canvas PNG → IPC → ffmpeg → MP4 before any editor work (PLAN §12 Phase 2). */
export function DevSpikePanel() {
  const project = useEditorStore((s) => s.project)
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState<SpikeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const dev = platform.dev
  if (!dev) return null

  const source = project.source
  const range = source ? spikeRange(source.frameCount) : null

  const run = async () => {
    const layout = computeLayout(project, 1080, 1920)
    if (!source || !layout || !range) return
    setResult(null)
    setError(null)
    setProgress(0)
    try {
      const framePng = await renderSpikeFrame(layout.video)
      const res = await dev.spikeExport(
        {
          sourcePath: source.path,
          startFrame: range.start,
          endFrame: range.end,
          videoRect: layout.video,
          framePng,
        },
        (p) => setProgress(p.fraction),
      )
      setResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setProgress(null)
    }
  }

  return (
    <PanelSection title="Dev · pipeline spike">
      <Button
        className="w-full justify-center"
        disabled={!range || progress !== null}
        onClick={run}
        data-testid="spike-run"
      >
        {range ? `Export frames ${range.start}–${range.end - 1}` : 'Import a video first'}
      </Button>
      {progress !== null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded bg-raised">
          <div className="h-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {result && (
        <div
          className="mt-2 space-y-1 break-all"
          data-testid="spike-result"
          data-ok={result.ok}
          data-output={result.outputPath}
        >
          {result.ok ? (
            <>
              <p className="text-fg">
                Done in {(result.elapsedMs / 1000).toFixed(1)} s ·{' '}
                {(result.durationSec / (result.elapsedMs / 1000)).toFixed(1)}× realtime
              </p>
              <button
                type="button"
                className="text-left text-muted underline"
                onClick={() => dev.showInFolder(result.outputPath)}
              >
                {result.outputPath}
              </button>
            </>
          ) : (
            <pre className="whitespace-pre-wrap text-[11px] text-warn">{result.error}</pre>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-warn">{error}</p>}
    </PanelSection>
  )
}
