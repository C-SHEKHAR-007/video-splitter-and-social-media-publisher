import { useId } from 'react'
import { useCountUp } from './effects'

/** A radial meter: used / limit, violet → cyan, turning amber near the limit. */
export function Gauge({
  label,
  used,
  limit,
  icon,
}: {
  label: string
  used: number
  limit: number
  icon?: React.ReactNode
}) {
  const id = useId()
  const shown = useCountUp(used)
  const k = limit > 0 ? Math.min(1, used / limit) : 0
  const r = 34
  const c = 2 * Math.PI * r
  const hot = k >= 0.9
  return (
    <div className="flex flex-col items-center gap-2" data-testid="home-gauge">
      <div className="relative h-[88px] w-[88px]">
        <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={hot ? '#f5a524' : '#8b5cf6'} />
              <stop offset="100%" stopColor={hot ? '#ef4444' : '#22d3ee'} />
            </linearGradient>
          </defs>
          <circle
            cx="40"
            cy="40"
            r={r}
            fill="none"
            stroke="var(--color-fg)"
            strokeOpacity="0.08"
            strokeWidth="6"
          />
          <circle
            cx="40"
            cy="40"
            r={r}
            fill="none"
            stroke={`url(#${id})`}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - k)}
            style={{
              transition: 'stroke-dashoffset 1s cubic-bezier(0.16, 1, 0.3, 1)',
              filter: 'drop-shadow(0 0 6px rgb(139 92 246 / 0.5))',
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          {icon && <span className="mb-0.5 text-muted">{icon}</span>}
          <span className="digits text-[17px] font-semibold leading-none">{shown}</span>
          <span className="text-[10px] text-faint">of {limit}</span>
        </div>
      </div>
      <span className="text-[11.5px] text-muted">{label}</span>
    </div>
  )
}
