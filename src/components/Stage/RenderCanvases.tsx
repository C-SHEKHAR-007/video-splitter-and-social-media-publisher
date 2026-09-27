import { useLayoutEffect, useRef } from 'react'
import { drawBackground, drawLayers, type RenderInput } from '@/render/overlayRenderer'
import { useRenderStore } from '@/store/renderStore'

/** Redraws only when `input` changes (not on every playback frame). */
function RenderCanvas({ input, kind }: { input: RenderInput; kind: 'background' | 'overlay' }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const setOverflow = useRenderStore((s) => s.setOverflow)
  const { width, height } = input.project.canvas

  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (kind === 'background') {
      drawBackground(ctx, input)
      return
    }
    const results = drawLayers(ctx, input)
    const overflow: Record<string, boolean> = {}
    for (const [id, r] of results) if (r.overflow) overflow[id] = true
    setOverflow(overflow)
  }, [input, kind, setOverflow, width, height])

  return (
    <canvas
      ref={ref}
      data-testid={`${kind}-canvas`}
      data-part={input.tokens.part}
      data-total={input.tokens.total}
      width={width}
      height={height}
      className="pointer-events-none absolute left-0 top-0"
      style={{ width, height }}
    />
  )
}

/** Under the video: the background, drawn by the shared renderer. */
export function BackgroundCanvas({ input }: { input: RenderInput }) {
  return <RenderCanvas input={input} kind="background" />
}

/** Over the video: every layer, drawn by the same renderer the export uses (PLAN §6). */
export function OverlayCanvas({ input }: { input: RenderInput }) {
  return <RenderCanvas input={input} kind="overlay" />
}
