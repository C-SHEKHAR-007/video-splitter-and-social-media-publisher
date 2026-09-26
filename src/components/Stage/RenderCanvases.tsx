import { useLayoutEffect, useRef } from 'react'
import { DESIGN_HEIGHT, DESIGN_WIDTH } from '@/models/geometry'
import { drawBackground, drawLayers, type RenderInput } from '@/render/overlayRenderer'
import { useRenderStore } from '@/store/renderStore'

type Draw = (ctx: CanvasRenderingContext2D) => void

function RenderCanvas({ draw, testId }: { draw: Draw; testId: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, DESIGN_WIDTH, DESIGN_HEIGHT)
    draw(ctx)
  })
  return (
    <canvas
      ref={ref}
      data-testid={testId}
      width={DESIGN_WIDTH}
      height={DESIGN_HEIGHT}
      className="pointer-events-none absolute left-0 top-0"
      style={{ width: DESIGN_WIDTH, height: DESIGN_HEIGHT }}
    />
  )
}

/** Under the video: the background, drawn by the shared renderer. */
export function BackgroundCanvas({ input }: { input: RenderInput }) {
  return <RenderCanvas testId="background-canvas" draw={(ctx) => drawBackground(ctx, input)} />
}

/** Over the video: every layer, drawn by the same renderer the export uses (PLAN §6). */
export function OverlayCanvas({ input }: { input: RenderInput }) {
  const setOverflow = useRenderStore((s) => s.setOverflow)
  return (
    <RenderCanvas
      testId="overlay-canvas"
      draw={(ctx) => {
        const results = drawLayers(ctx, input)
        const overflow: Record<string, boolean> = {}
        for (const [id, r] of results) if (r.overflow) overflow[id] = true
        queueMicrotask(() => setOverflow(overflow))
      }}
    />
  )
}
