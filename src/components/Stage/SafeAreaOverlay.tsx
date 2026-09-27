import { useEditorStore } from '@/store/editorStore'

/** Shades the edges a platform UI (e.g. Reels buttons) may cover. Shown only when the guide is enabled. */
export function SafeAreaOverlay() {
  const { width, height, safeArea } = useEditorStore((s) => s.project.canvas)
  const { top, right, bottom, left } = safeArea
  const shade = 'absolute bg-warn/[0.05]'
  const innerH = Math.max(0, height - top - bottom)

  return (
    <div className="pointer-events-none absolute inset-0" data-testid="safe-area">
      <div className={shade} style={{ left: 0, top: 0, width, height: top }} />
      <div className={shade} style={{ left: 0, top: height - bottom, width, height: bottom }} />
      <div className={shade} style={{ left: 0, top, width: left, height: innerH }} />
      <div className={shade} style={{ left: width - right, top, width: right, height: innerH }} />
      <div
        className="absolute border-4 border-dashed border-warn/40"
        style={{ left, top, width: Math.max(0, width - left - right), height: innerH }}
      />
    </div>
  )
}
