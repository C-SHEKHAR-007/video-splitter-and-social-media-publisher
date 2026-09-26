import type { Layout } from '@/layout/computeLayout'
import { createId } from '@/utils/ids'
import { DESIGN_WIDTH } from './geometry'
import type { Anchor, ImageAsset, ImageLayer, TextLayer } from './layer'

function zoneHeight(anchor: Anchor, layout: Layout | null): number {
  if (!layout) return 656
  if (anchor === 'top-zone') return layout.zones.top.height
  if (anchor === 'bottom-zone') return layout.zones.bottom.height
  if (anchor === 'video') return layout.video.height
  return 1920
}

/**
 * A centred title in the top zone (or wherever `anchor` says). 760 px wide so a centred title stays inside
 * the default safe area (left 40, right 160).
 */
export function createTextLayer(layout: Layout | null, patch: Partial<TextLayer> = {}): TextLayer {
  const anchor = patch.anchor ?? 'top-zone'
  const width = 760
  const height = 200
  const zh = zoneHeight(anchor, layout)
  return {
    id: createId(),
    type: 'text',
    name: 'Text',
    anchor,
    x: (DESIGN_WIDTH - width) / 2,
    y: Math.max(0, Math.round((zh - height) / 2)),
    width,
    height,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: 'Your title',
    fontFamily: 'Poppins',
    fontSize: 80,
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

/** An image fitted to `maxSize`, keeping its aspect ratio. Logos go bottom-right, smaller. */
export function createImageLayer(
  asset: ImageAsset,
  layout: Layout | null,
  opts: { kind: 'image' | 'logo' } = { kind: 'image' },
): ImageLayer {
  const logo = opts.kind === 'logo'
  const maxSize = logo ? 200 : 480
  const s = Math.min(maxSize / asset.width, maxSize / asset.height, 1)
  const width = Math.max(8, Math.round(asset.width * s))
  const height = Math.max(8, Math.round(asset.height * s))
  const anchor: Anchor = 'bottom-zone'
  const zh = zoneHeight(anchor, layout)
  return {
    id: createId(),
    type: 'image',
    name: logo ? 'Logo' : asset.name.replace(/\.[^.]+$/, '') || 'Image',
    anchor,
    x: logo ? DESIGN_WIDTH - width - 200 : Math.round((DESIGN_WIDTH - width) / 2),
    y: Math.max(0, Math.round((zh - height) / 2)),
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
