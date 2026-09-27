import { useThumbnail } from '@/hooks/useThumbnail'

const COUNT = 24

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

/** Thumbnails along the track, so scene changes are visible while placing cuts. */
export function Filmstrip({
  path,
  duration,
  xOf,
  height,
}: {
  path: string
  duration: number
  xOf: (t: number) => number
  height: number
}) {
  const step = duration / COUNT
  return (
    <div className="pointer-events-none absolute inset-x-0" style={{ height }} data-testid="filmstrip">
      {Array.from({ length: COUNT }, (_, i) => (
        <Tile
          key={i}
          path={path}
          time={(i + 0.5) * step}
          left={xOf(i * step)}
          width={Math.max(1, xOf((i + 1) * step) - xOf(i * step))}
        />
      ))}
    </div>
  )
}
