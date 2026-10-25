import { useEffect, useRef, useState, type MouseEvent } from 'react'

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** Counts up to `target` (ease-out), once it is known. Numbers land exactly on the target. */
export function useCountUp(target: number, ms = 900): number {
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  const still = reduced()
  useEffect(() => {
    if (still) return
    const start = performance.now()
    const begin = from.current
    let frame = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms)
      const v = Math.round(begin + (target - begin) * (1 - Math.pow(1 - k, 3)))
      setShown(v)
      if (k < 1) frame = requestAnimationFrame(step)
      else from.current = target
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, ms, still])
  return still ? target : shown
}

/** The current time, ticking every `every` ms. */
export function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(t)
  }, [every])
  return now
}

/** Pointer position on a `.spotlight` element, for its light pool. */
export function spotlight(e: MouseEvent<HTMLElement>): void {
  const el = e.currentTarget
  const r = el.getBoundingClientRect()
  el.style.setProperty('--mx', `${e.clientX - r.left}px`)
  el.style.setProperty('--my', `${e.clientY - r.top}px`)
}

/** "Good morning" / "Good afternoon" / "Good evening". */
export function greeting(date = new Date()): string {
  const h = date.getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** T-minus: "02:14:09", or "3 d 04:10" beyond a day. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(s / 86_400)
  const hh = String(Math.floor((s % 86_400) / 3600)).padStart(2, '0')
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return d ? `${d} d ${hh}:${mm}` : `${hh}:${mm}:${ss}`
}
