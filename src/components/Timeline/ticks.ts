const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]

/** Major tick spacing (seconds) so labels are at least `minPx` apart. */
export function tickStep(pxPerSecond: number, minPx = 72): number {
  return STEPS.find((s) => s * pxPerSecond >= minPx) ?? STEPS.at(-1)!
}

export function tickLabel(seconds: number, step: number): string {
  const m = Math.floor(seconds / 60)
  const h = Math.floor(m / 60)
  const s = seconds - m * 60
  const sec = step < 1 ? s.toFixed(1).padStart(4, '0') : String(Math.round(s)).padStart(2, '0')
  return h > 0 ? `${h}:${String(m % 60).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}
