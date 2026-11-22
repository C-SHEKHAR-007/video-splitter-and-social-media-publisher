import { useThumbnail } from '@/hooks/useThumbnail'

/** About this wide on screen, whatever the zoom. */
const TILE_PX = 64
/** Tile lengths (seconds) a zoom snaps to, so zooming back reuses the thumbnails already made. */
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200]
const MAX_TILES = 120

function Tile({ path, time, left, width }: { path: string; time: number; left: number; width: number }) {
  const url = useThumbnail(path, time, 120, 'low')
  return (
    <div
      className="absolute top-0 h-full overflow-hidden border-r border-app/60 bg-panel"
      style={{ left, width }}
    >
      {url && <img src={url} alt="" className="h-full w-full object-cover opacity-80" draggable={false} />}
    </div>
  )
}

/**
 * Thumbnails along the track, so scene changes are visible while placing cuts (PLAN rev 22): they follow
 * the zoom, and only those on screen (and a screen either side) are made.
 */
export function Filmstrip({
  path,
  duration,
  xOf,
  pps,
  pad,
  scrollLeft,
  viewWidth,
  height,
}: {
  path: string
  duration: number
  xOf: (t: number) => number
  /** Pixels per second at this zoom. */
  pps: number
  pad: number
  scrollLeft: number
  viewWidth: number
  height: number
}) {
  if (duration <= 0 || pps <= 0) return null
  const step = STEPS.find((s) => s * pps >= TILE_PX) ?? STEPS[STEPS.length - 1]!
  const from = Math.max(0, Math.floor((scrollLeft - pad - viewWidth) / pps / step))
  const to = Math.min(Math.ceil(duration / step), Math.ceil((scrollLeft - pad + 2 * viewWidth) / pps / step))
  const tiles: number[] = []
  for (let i = from; i < to && tiles.length < MAX_TILES; i++) tiles.push(i)
  return (
    <div
      className="pointer-events-none absolute inset-x-0"
      style={{ height }}
      data-testid="filmstrip"
      data-step={step}
    >
      {tiles.map((i) => {
        const start = i * step
        const end = Math.min(duration, start + step)
        return (
          <Tile
            key={`${step}-${i}`}
            path={path}
            time={Math.min(duration - 0.05, (start + end) / 2)}
            left={xOf(start)}
            width={Math.max(1, xOf(end) - xOf(start))}
          />
        )
      })}
    </div>
  )
}
