import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize, Minus, Plus } from 'lucide-react'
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

const ZOOM_STEP = 1.25

/**
 * The preview at the project's canvas size, CSS-scaled to fit (PLAN §4), zoomable (Ctrl + wheel, or the
 * buttons; PLAN rev 22). Stack: background canvas → video → overlay canvas → guides → interaction.
 * Everything inside works in canvas px at any zoom.
 */
export function VideoStage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const input = useRenderInput()
  const { project, designLayout } = input
  const { width, height, safeAreaEnabled } = project.canvas
  const fit = useStageScale(containerRef, width, height)
  const zoom = useUiStore((s) => s.stageZoom)
  const setZoom = useUiStore((s) => s.setStageZoom)
  const scale = fit * zoom
  const showZoneGuides = useUiStore((s) => s.showZoneGuides)
  // Zooming keeps the point under the pointer (or the middle) where it was.
  const anchor = useRef<{ x: number; y: number; ratio: number } | null>(null)

  const zoomTo = useCallback(
    (next: number, at?: { x: number; y: number }) => {
      const el = scrollRef.current
      const zoom = useUiStore.getState().stageZoom
      const clamped = Math.min(16, Math.max(1, next))
      if (!el || clamped === zoom) return
      const box = el.getBoundingClientRect()
      anchor.current = {
        x: at ? at.x - box.left : box.width / 2,
        y: at ? at.y - box.top : box.height / 2,
        ratio: clamped / zoom,
      }
      setZoom(clamped)
    },
    [setZoom],
  )
  useLayoutEffect(() => {
    const el = scrollRef.current
    const a = anchor.current
    if (!el || !a) return
    anchor.current = null
    el.scrollLeft = (el.scrollLeft + a.x) * a.ratio - a.x
    el.scrollTop = (el.scrollTop + a.y) * a.ratio - a.y
  }, [zoom])
  // A new canvas size starts fitted.
  useLayoutEffect(() => setZoom(1), [width, height, setZoom])

  // Ctrl/Cmd + wheel zooms around the pointer (a native listener: React's wheel events are passive).
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const z = useUiStore.getState().stageZoom
      zoomTo(z * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), { x: e.clientX, y: e.clientY })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomTo])

  return (
    <div ref={containerRef} className="relative min-h-0 overflow-hidden bg-app/40">
      {!project.source && <NoVideoPrompt />}
      {project.source && <PreviewStatus path={project.source.path} />}
      <div
        ref={scrollRef}
        className={`absolute inset-0 ${zoom > 1 ? 'overflow-auto' : 'overflow-hidden'}`}
        data-testid="stage-scroll"
      >
        <div
          className="flex min-h-full min-w-full items-center justify-center"
          style={{ padding: zoom > 1 ? 24 : 0 }}
        >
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
        </div>
      </div>
      <div className="absolute bottom-2 right-3 flex items-center gap-1 rounded-md bg-panel/80 px-1 font-mono text-[11px] text-faint backdrop-blur">
        <span className="px-1" data-testid="canvas-size">
          {width} × {height} · {Math.round(scale * 100)}%
        </span>
        <ZoomButton
          label="Zoom out (Ctrl + wheel)"
          testId="stage-zoom-out"
          disabled={zoom <= 1}
          onClick={() => zoomTo(zoom / ZOOM_STEP)}
        >
          <Minus size={12} />
        </ZoomButton>
        <ZoomButton
          label="Zoom in (Ctrl + wheel)"
          testId="stage-zoom-in"
          disabled={zoom >= 16}
          onClick={() => zoomTo(zoom * ZOOM_STEP)}
        >
          <Plus size={12} />
        </ZoomButton>
        <ZoomButton
          label="Zoom to actual pixels (1:1)"
          testId="stage-zoom-100"
          disabled={fit <= 0 || fit >= 1}
          onClick={() => zoomTo(1 / fit)}
        >
          1:1
        </ZoomButton>
        <ZoomButton
          label="Fit the canvas"
          testId="stage-zoom-fit"
          disabled={zoom === 1}
          onClick={() => zoomTo(1)}
        >
          <Maximize size={12} />
        </ZoomButton>
      </div>
    </div>
  )
}

function ZoomButton(props: {
  label: string
  testId: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex h-6 min-w-6 items-center justify-center rounded px-1 text-muted hover:bg-fg/[0.08] hover:text-fg disabled:opacity-30"
    >
      {props.children}
    </button>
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
