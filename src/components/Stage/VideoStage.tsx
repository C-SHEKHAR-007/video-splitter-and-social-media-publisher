import { useRef, useState } from 'react'
import { useRenderInput } from '@/hooks/useRenderInput'
import { useStageScale } from '@/hooks/useStageScale'
import { useUiStore } from '@/store/uiStore'
import { ZoneGuides } from './Guides'
import { InteractionLayer } from './InteractionLayer'
import { BackgroundCanvas, OverlayCanvas } from './RenderCanvases'
import { SafeAreaOverlay } from './SafeAreaOverlay'
import { VideoPreview } from './VideoPreview'
import { Film } from 'lucide-react'
import { importVideo } from '@/services/importVideo'
import { PreviewStatus } from './PreviewStatus'

/**
 * The preview at the project's canvas size, CSS-scaled to fit (PLAN §4).
 * Stack: background canvas → video → overlay canvas → guides → interaction/handles.
 */
export function VideoStage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const input = useRenderInput()
  const { project, designLayout } = input
  const { width, height, safeAreaEnabled } = project.canvas
  const scale = useStageScale(containerRef, width, height)
  const showZoneGuides = useUiStore((s) => s.showZoneGuides)

  return (
    <div
      ref={containerRef}
      className="relative flex min-h-0 items-center justify-center overflow-hidden bg-app/40"
    >
      {!project.source && <NoVideoPrompt />}
      {project.source && <PreviewStatus path={project.source.path} />}
      {scale > 0 && (
        <div
          className="relative shadow-[0_0_0_1px_var(--color-line),0_20px_60px_rgba(0,0,0,0.5)]"
          style={{ width: width * scale, height: height * scale }}
        >
          <div
            data-testid="stage-canvas"
            data-scale={scale}
            className="absolute left-0 top-0 origin-top-left overflow-hidden"
            style={{ width, height, transform: `scale(${scale})` }}
          >
            <BackgroundCanvas input={input} />
            {project.source && designLayout ? (
              <VideoPreview source={project.source} rect={designLayout.video} />
            ) : (
              <EmptyVideoPlaceholder width={width} height={height} />
            )}
            <OverlayCanvas input={input} />
            {showZoneGuides && <ZoneGuides layout={designLayout} scale={scale} width={width} />}
            {safeAreaEnabled && <SafeAreaOverlay />}
          </div>
          {/* Not clipped: selection handles may overhang the canvas edge (e.g. a video that fills it). */}
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{ width, height, transform: `scale(${scale})` }}
          >
            <InteractionLayer layout={designLayout} scale={scale} />
          </div>
        </div>
      )}
      <div
        className="pointer-events-none absolute bottom-2 right-3 font-mono text-[11px] text-faint"
        data-testid="canvas-size"
      >
        {width} × {height} · {Math.round(scale * 100)}%
      </div>
    </div>
  )
}

function EmptyVideoPlaceholder({ width, height }: { width: number; height: number }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center text-faint" style={{ width, height }}>
      <span style={{ fontSize: Math.round(Math.min(width, height) / 24) }}>The video goes here</span>
    </div>
  )
}

/** Editing on an empty canvas: a slim prompt above it, so the design underneath stays visible. */
function NoVideoPrompt() {
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full border border-line bg-raised/95 py-1 pl-4 pr-1 shadow-xl">
      <span className="text-muted">{error ?? 'No video yet'}</span>
      <button
        type="button"
        data-testid="stage-import"
        className="bg-brand-gradient flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-white"
        onClick={async () => setError(await importVideo())}
      >
        <Film size={13} /> Choose a video…
      </button>
    </div>
  )
}
