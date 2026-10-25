import type { CSSProperties } from 'react'

const FRAMES = [265, 210, 320, 180, 290, 230, 340, 160, 250, 200, 300, 190]
const PARTS = [
  { hue: 265, label: '1/3', span: '0:00–1:30', delay: '0s' },
  { hue: 200, label: '2/3', span: '1:30–3:00', delay: '2s' },
  { hue: 320, label: '3/3', span: '3:00–4:30', delay: '4s' },
]

/**
 * Studio home's visual: a film strip runs through a laser, and each cut lifts out as a 9:16 part that
 * plays to the end. CSS motion only (index.css: .split-*), at rest with reduced motion.
 */
export function SplitLaser() {
  return (
    <div
      className="relative aspect-square w-full max-w-[380px] overflow-hidden rounded-2xl border border-line/70 bg-[radial-gradient(circle_at_50%_40%,rgba(139,92,246,0.18),transparent_62%),linear-gradient(rgba(238,240,246,0.025)_1px,transparent_1px),linear-gradient(90deg,rgba(238,240,246,0.025)_1px,transparent_1px),#0d1017] [background-size:auto,26px_26px,26px_26px,auto]"
      aria-hidden="true"
      data-testid="split-laser"
    >
      <div className="absolute inset-x-0 top-[8%] flex justify-center gap-[5%]">
        {PARTS.map((p) => (
          <div key={p.label} className="flex w-[23%] flex-col items-center gap-1.5">
            <div
              className="split-reel relative aspect-[9/16] w-full overflow-hidden rounded-[10px] border border-white/15"
              style={{ '--h': p.hue, '--d': p.delay } as CSSProperties}
            >
              <span className="absolute left-1.5 top-1.5 rounded bg-black/50 px-1 font-mono text-[9px] font-semibold text-white">
                {p.label}
              </span>
              <span className="absolute inset-x-1.5 bottom-[18%] grid gap-1">
                <i className="h-[3px] w-4/5 rounded bg-white/70" />
                <i className="h-[3px] w-1/2 rounded bg-white/40" />
              </span>
              <span className="split-progress absolute inset-x-1.5 bottom-1.5 h-[3px] overflow-hidden rounded bg-white/25" />
            </div>
            <span
              className="split-time font-mono text-[9.5px] text-faint"
              style={{ '--d': p.delay } as CSSProperties}
            >
              {p.span}
            </span>
          </div>
        ))}
      </div>

      <div className="split-strip absolute inset-x-0 bottom-[14%] h-[24%] overflow-hidden border-y border-white/[0.08] bg-black/35">
        <div className="split-track flex h-full w-max gap-1.5 py-[14px]">
          {[...FRAMES, ...FRAMES].map((h, i) => (
            <div
              key={i}
              className="split-frame h-full w-14 flex-none rounded"
              style={{ '--h': h } as CSSProperties}
            />
          ))}
        </div>
      </div>
      <div className="split-flash absolute bottom-[14%] left-1/2 h-[24%] w-12 -translate-x-1/2" />
      <div className="split-laser absolute bottom-[9%] left-1/2 h-[34%] w-[2px] -translate-x-1/2" />
      <span className="absolute bottom-[3%] left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[10px] text-muted">
        4:30 video → 3 parts of 1:30
      </span>
    </div>
  )
}
