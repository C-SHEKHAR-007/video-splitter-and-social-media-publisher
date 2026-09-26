import { DESIGN_HEIGHT, DESIGN_WIDTH } from '@/models/geometry'
import { useEditorStore } from '@/store/editorStore'

/** Shades the edges the Reels UI is likely to cover (PLAN §4, fix P1). */
export function SafeAreaOverlay() {
  const { top, right, bottom, left } = useEditorStore((s) => s.project.canvas.safeArea)
  const shade = 'absolute bg-warn/[0.05]'

  return (
    <div className="pointer-events-none absolute inset-0" data-testid="safe-area">
      <div className={shade} style={{ left: 0, top: 0, width: DESIGN_WIDTH, height: top }} />
      <div
        className={shade}
        style={{ left: 0, top: DESIGN_HEIGHT - bottom, width: DESIGN_WIDTH, height: bottom }}
      />
      <div className={shade} style={{ left: 0, top, width: left, height: DESIGN_HEIGHT - top - bottom }} />
      <div
        className={shade}
        style={{ left: DESIGN_WIDTH - right, top, width: right, height: DESIGN_HEIGHT - top - bottom }}
      />
      <div
        className="absolute border-4 border-dashed border-warn/40"
        style={{ left, top, width: DESIGN_WIDTH - left - right, height: DESIGN_HEIGHT - top - bottom }}
      />
    </div>
  )
}
