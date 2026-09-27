import type { Layout } from '@/layout/computeLayout'

/** Dashed lines at the video's top and bottom edges: where the areas above and below the video begin. */
export function ZoneGuides({
  layout,
  scale,
  width,
}: {
  layout: Layout | null
  scale: number
  width: number
}) {
  if (!layout) return null
  const w = Math.max(1, 1.5 / scale)
  const { video } = layout
  return (
    <div className="pointer-events-none absolute inset-0" data-testid="zone-guides">
      {[video.y, video.y + video.height].map((y) => (
        <div
          key={y}
          className="absolute left-0 border-t border-dashed border-sky-400/60"
          style={{ top: y, width, borderTopWidth: w }}
        />
      ))}
    </div>
  )
}

/** Snap lines shown while dragging. */
export function SnapGuides({
  guides,
  scale,
  width,
  height,
}: {
  guides: { x: number[]; y: number[] } | null
  scale: number
  width: number
  height: number
}) {
  if (!guides) return null
  const w = Math.max(1, 1.5 / scale)
  return (
    <div className="pointer-events-none absolute inset-0">
      {guides.x.map((x) => (
        <div
          key={`x${x}`}
          className="absolute top-0 bg-accent"
          style={{ left: x - w / 2, width: w, height }}
        />
      ))}
      {guides.y.map((y) => (
        <div
          key={`y${y}`}
          className="absolute left-0 bg-accent"
          style={{ top: y - w / 2, height: w, width }}
        />
      ))}
    </div>
  )
}
