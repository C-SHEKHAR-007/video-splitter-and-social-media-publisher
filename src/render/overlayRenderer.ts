import { layerRect } from '@/layout/anchors'
import type { Layout } from '@/layout/computeLayout'
import type { Rect } from '@/models/geometry'
import type { ImageLayer, Layer, TextLayer } from '@/models/layer'
import type { Project } from '@/models/project'
import { cssFont, effectiveLetterSpacing } from './fontCatalog'
import { layoutText, type Measure, type TextLayoutResult } from './textLayout'
import { resolveTokens, type TokenContext } from './tokens'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface RenderInput {
  project: Project
  /** Layout computed at canvas size (design space); anchors resolve against it. */
  designLayout: Layout | null
  images: Map<string, ImageBitmap>
  tokens: TokenContext
  /** Canvas px → output px (1 for the preview, e.g. 0.5 for a half-size export). */
  scale: number
}

// ---------------------------------------------------------------------------------------------
// The ONLY code that draws layers (PLAN §6). Preview and export both call these functions.
// ---------------------------------------------------------------------------------------------

export function drawBackground(ctx: Ctx, { project, images, scale }: RenderInput): void {
  const bg = project.canvas.background
  const w = project.canvas.width
  const h = project.canvas.height
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  if (bg.type === 'color') {
    ctx.fillStyle = bg.color
    ctx.fillRect(0, 0, w, h)
  } else if (bg.type === 'gradient') {
    const rad = ((bg.angle - 90) * Math.PI) / 180
    const half = Math.abs((w / 2) * Math.cos(rad)) + Math.abs((h / 2) * Math.sin(rad))
    const dx = Math.cos(rad) * half
    const dy = Math.sin(rad) * half
    const g = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy)
    g.addColorStop(0, bg.from)
    g.addColorStop(1, bg.to)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  } else {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, w, h)
    const img = images.get(bg.assetId)
    if (img) drawFitted(ctx, img, { x: 0, y: 0, width: w, height: h }, bg.fit)
  }
  ctx.restore()
}

/** Draws every visible layer in z-order. Returns per-layer text layout results (for overflow checks). */
export function drawLayers(ctx: Ctx, input: RenderInput): Map<string, TextLayoutResult> {
  const results = new Map<string, TextLayoutResult>()
  for (const layer of input.project.layers) {
    if (!layer.visible) continue
    ctx.save()
    ctx.setTransform(input.scale, 0, 0, input.scale, 0, 0)
    const rect = layerRect(layer, input.designLayout, input.project.canvas)
    applyLayerTransform(ctx, layer, rect)
    if (layer.type === 'text') results.set(layer.id, drawText(ctx, layer, rect, input.tokens))
    else drawImage(ctx, layer, rect, input.images)
    ctx.restore()
  }
  return results
}

/** Export frame: background, a transparent hole over the video, then layers (PLAN §6, fix F9). */
export function drawExportFrame(
  ctx: Ctx,
  input: RenderInput,
  videoRectOut: Rect,
): Map<string, TextLayoutResult> {
  drawBackground(ctx, input)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(videoRectOut.x, videoRectOut.y, videoRectOut.width, videoRectOut.height)
  ctx.restore()
  return drawLayers(ctx, input)
}

// ---------------------------------------------------------------------------------------------

function applyLayerTransform(ctx: Ctx, layer: Layer, rect: Rect): void {
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity))
  if (layer.rotation) {
    const cx = rect.x + rect.width / 2
    const cy = rect.y + rect.height / 2
    ctx.translate(cx, cy)
    ctx.rotate((layer.rotation * Math.PI) / 180)
    ctx.translate(-cx, -cy)
  }
}

/** `spacing`: the letter spacing for the whole text as shown (tokens filled in), the same for every piece. */
export function canvasMeasure(ctx: Ctx, layer: TextLayer, spacing: number): Measure {
  return (text, fontSize) => {
    ctx.font = cssFont(layer, fontSize)
    ctx.letterSpacing = `${spacing}px`
    const m = ctx.measureText(text)
    return { width: m.width, ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent }
  }
}

/** Judged on the text as shown: a {name} may bring in Hindi, whose letters must stay joined. */
export function shownSpacing(layer: TextLayer, tokens: TokenContext): number {
  return effectiveLetterSpacing({ ...layer, text: resolveTokens(layer.text, tokens) })
}

export function textPadding(layer: TextLayer): number {
  return layer.box ? layer.box.padding : 0
}

export function layoutTextLayer(ctx: Ctx, layer: TextLayer, tokens: TokenContext): TextLayoutResult {
  const pad = textPadding(layer)
  return layoutText(
    {
      text: resolveTokens(layer.text, tokens),
      fontSize: layer.fontSize,
      lineHeight: layer.lineHeight,
      maxWidth: Math.max(1, layer.width - pad * 2),
      maxHeight: Math.max(1, layer.height - pad * 2),
      autoFit: layer.autoFit,
    },
    canvasMeasure(ctx, layer, shownSpacing(layer, tokens)),
  )
}

function drawText(ctx: Ctx, layer: TextLayer, rect: Rect, tokens: TokenContext): TextLayoutResult {
  const result = layoutTextLayer(ctx, layer, tokens)
  const pad = textPadding(layer)
  const inner = {
    x: rect.x + pad,
    y: rect.y + pad,
    width: rect.width - pad * 2,
    height: rect.height - pad * 2,
  }

  const top =
    layer.verticalAlign === 'top'
      ? inner.y
      : layer.verticalAlign === 'bottom'
        ? inner.y + inner.height - result.blockHeight
        : inner.y + (inner.height - result.blockHeight) / 2
  const lineX = (w: number) =>
    layer.align === 'left'
      ? inner.x
      : layer.align === 'right'
        ? inner.x + inner.width - w
        : inner.x + (inner.width - w) / 2

  if (layer.box && result.lines.some((l) => l.text)) {
    const widest = Math.max(...result.lines.map((l) => l.width))
    ctx.fillStyle = layer.box.color
    ctx.beginPath()
    ctx.roundRect(
      lineX(widest) - pad,
      top - pad,
      widest + pad * 2,
      result.blockHeight + pad * 2,
      layer.box.radius,
    )
    ctx.fill()
  }

  ctx.font = cssFont(layer, result.fontSize)
  ctx.letterSpacing = `${shownSpacing(layer, tokens)}px`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  const glyphHeight = result.ascent + result.descent
  result.lines.forEach((line, i) => {
    const x = lineX(line.width)
    const y = top + i * result.lineHeightPx + (result.lineHeightPx - glyphHeight) / 2 + result.ascent
    if (layer.shadow) {
      ctx.shadowColor = layer.shadow.color
      // Canvas shadows ignore the transform, so scale them to the output like everything else.
      const m = ctx.getTransform()
      const k = Math.hypot(m.a, m.b)
      ctx.shadowBlur = layer.shadow.blur * k
      ctx.shadowOffsetX = layer.shadow.offsetX * k
      ctx.shadowOffsetY = layer.shadow.offsetY * k
    }
    if (layer.stroke && layer.stroke.width > 0) {
      ctx.strokeStyle = layer.stroke.color
      ctx.lineWidth = layer.stroke.width * 2 // centred on the outline; half is hidden under the fill
      ctx.strokeText(line.text, x, y)
      ctx.shadowColor = 'transparent'
    }
    ctx.fillStyle = layer.color
    ctx.fillText(line.text, x, y)
    ctx.shadowColor = 'transparent'
  })
  return result
}

function drawImage(ctx: Ctx, layer: ImageLayer, rect: Rect, images: Map<string, ImageBitmap>): void {
  const img = images.get(layer.assetId)
  if (!img) return
  if (layer.radius > 0) {
    ctx.beginPath()
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, layer.radius)
    ctx.clip()
  }
  drawFitted(ctx, img, rect, layer.fit)
}

function drawFitted(ctx: Ctx, img: ImageBitmap, box: Rect, fit: 'contain' | 'cover' | 'stretch'): void {
  if (fit === 'stretch') {
    ctx.drawImage(img, box.x, box.y, box.width, box.height)
    return
  }
  const s =
    fit === 'contain'
      ? Math.min(box.width / img.width, box.height / img.height)
      : Math.max(box.width / img.width, box.height / img.height)
  const w = img.width * s
  const h = img.height * s
  ctx.save()
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.width, box.height)
  ctx.clip()
  ctx.drawImage(img, box.x + (box.width - w) / 2, box.y + (box.height - h) / 2, w, h)
  ctx.restore()
}
