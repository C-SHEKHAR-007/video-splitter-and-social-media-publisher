import { useMemo, useRef } from 'react'
import { computeLayout } from '@/layout/computeLayout'
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '@/models/geometry'
import { useStageScale } from '@/hooks/useStageScale'
import { useEditorStore } from '@/store/editorStore'
import { useUiStore } from '@/store/uiStore'
import { SafeAreaOverlay } from './SafeAreaOverlay'
import { VideoPreview } from './VideoPreview'

/** The 9:16 preview. Internally always 1080×1920 design px, CSS-scaled to fit (PLAN §4). */
export function VideoStage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const scale = useStageScale(containerRef, DESIGN_WIDTH, DESIGN_HEIGHT)
  const project = useEditorStore((s) => s.project)
  const showSafeArea = useUiStore((s) => s.showSafeArea)
  const layout = useMemo(() => computeLayout(project, DESIGN_WIDTH, DESIGN_HEIGHT), [project])
  const { background } = project.canvas
  const bg = background.type === 'color' ? background.color : '#000'

  return (
    <div
      ref={containerRef}
      className="relative flex min-h-0 items-center justify-center overflow-hidden bg-app"
    >
      {scale > 0 && (
        <div
          className="relative shadow-[0_0_0_1px_var(--color-line),0_20px_60px_rgba(0,0,0,0.5)]"
          style={{ width: DESIGN_WIDTH * scale, height: DESIGN_HEIGHT * scale }}
        >
          <div
            data-testid="stage-canvas"
            className="absolute left-0 top-0 origin-top-left overflow-hidden"
            style={{
              width: DESIGN_WIDTH,
              height: DESIGN_HEIGHT,
              transform: `scale(${scale})`,
              background: bg,
            }}
          >
            {project.source && layout ? (
              <VideoPreview source={project.source} rect={layout.video} />
            ) : (
              <EmptyVideoPlaceholder />
            )}
            {showSafeArea && <SafeAreaOverlay />}
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 right-3 font-mono text-[11px] text-faint">
        1080 × 1920 · {Math.round(scale * 100)}%
      </div>
    </div>
  )
}

/** Where a 16:9 source would sit, until one is imported. */
function EmptyVideoPlaceholder() {
  return (
    <div
      className="absolute left-0 flex items-center justify-center border-y-4 border-dashed border-line text-faint"
      style={{ top: 656, width: DESIGN_WIDTH, height: 608 }}
    >
      <span className="text-[44px]">Import a video to start</span>
    </div>
  )
}
