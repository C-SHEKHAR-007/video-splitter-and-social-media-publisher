import type { Layout } from '@/layout/computeLayout'
import { createId } from '@/utils/ids'
import type { Size } from './geometry'
import type { Anchor, ImageAsset, ImageLayer, TextLayer } from './layer'

function anchorHeight(anchor: Anchor, layout: Layout | null, canvas: Size): number {
  if (!layout || anchor === 'canvas') return canvas.height
  if (anchor === 'top-zone') return layout.zones.top.height
  if (anchor === 'bottom-zone') return layout.zones.bottom.height
  return layout.video.height
}

/**
 * A title centred horizontally near the top of the canvas (or wherever `patch` says).
 * Sizes scale with the canvas: on 1080×1920 it is 760 px wide with an 80 px font, inside the default Reels safe area.
 */
export function createTextLayer(
  canvas: Size,
  layout: Layout | null,
  patch: Partial<TextLayer> = {},
): TextLayer {
  const anchor = patch.anchor ?? 'canvas'
  const unit = Math.min(canvas.width, canvas.height) / 1080
  const width = Math.round(Math.min(canvas.width * 0.9, 760 * unit))
  const height = Math.round(200 * unit)
  const zh = anchorHeight(anchor, layout, canvas)
  const y = anchor === 'canvas' ? Math.round(canvas.height * 0.1) : Math.max(0, Math.round((zh - height) / 2))
  return {
    id: createId(),
    type: 'text',
    name: 'Text',
    anchor,
    x: Math.round((canvas.width - width) / 2),
    y,
    width,
    height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: 'Your title',
    fontFamily: 'Poppins',
    fontSize: Math.max(12, Math.round(80 * unit)),
    fontWeight: 800,
    italic: false,
    color: '#FFFFFF',
    align: 'center',
    verticalAlign: 'middle',
    lineHeight: 1.15,
    letterSpacing: 0,
    autoFit: true,
    ...patch,
  }
}

/** An image centred on the canvas, or a logo in the bottom-right corner; aspect ratio kept, never upscaled. */
export function createImageLayer(
  asset: ImageAsset,
  canvas: Size,
  opts: { kind: 'image' | 'logo' } = { kind: 'image' },
): ImageLayer {
  const logo = opts.kind === 'logo'
  const unit = Math.min(canvas.width, canvas.height) / 1080
  const maxSize = (logo ? 200 : 480) * unit
  const s = Math.min(maxSize / asset.width, maxSize / asset.height, 1)
  const width = Math.max(8, Math.round(asset.width * s))
  const height = Math.max(8, Math.round(asset.height * s))
  const margin = Math.round(60 * unit)
  return {
    id: createId(),
    type: 'image',
    name: logo ? 'Logo' : asset.name.replace(/\.[^.]+$/, '') || 'Image',
    anchor: 'canvas',
    x: logo ? canvas.width - width - margin : Math.round((canvas.width - width) / 2),
    y: logo ? canvas.height - height - margin : Math.round((canvas.height - height) / 2),
    width,
    height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: asset.id,
    fit: 'contain',
    radius: 0,
  }
}
