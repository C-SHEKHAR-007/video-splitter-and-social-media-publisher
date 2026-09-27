import { useLayoutEffect, useRef } from 'react'
import { useAudioStore } from '@/store/audioStore'

/** The loudness envelope for the visible part of the track (pauses show as gaps). */
export function Waveform(props: {
  path: string
  pps: number
  pad: number
  scrollLeft: number
  width: number
  height: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const entry = useAudioStore((s) => s.byPath[props.path])
  const { pps, pad, scrollLeft, width, height } = props

  useLayoutEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !entry?.levels || !entry.perSecond) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = 'rgba(230, 233, 242, 0.28)'
    const { levels, perSecond } = entry
    for (let x = 0; x < width; x++) {
      const t0 = (scrollLeft + x - pad) / pps
      const t1 = (scrollLeft + x + 1 - pad) / pps
      if (t1 < 0) continue
      const b0 = Math.max(0, Math.floor(t0 * perSecond))
      const b1 = Math.min(levels.length, Math.max(b0 + 1, Math.ceil(t1 * perSecond)))
      if (b0 >= levels.length) break
      let peak = 0
      for (let b = b0; b < b1; b++) if (levels[b]! > peak) peak = levels[b]!
      // Show roughly −60..0 dB; quieter is flat.
      const h = Math.max(0, (peak / 255 - 0.25) / 0.75) * height
      ctx.fillRect(x, (height - h) / 2, 1, Math.max(h, 0.5))
    }
  }, [entry, pps, pad, scrollLeft, width, height])

  if (!entry?.levels) return null
  return (
    <canvas
      ref={ref}
      data-testid="waveform"
      className="pointer-events-none absolute top-0"
      style={{ left: scrollLeft, width, height }}
    />
  )
}
