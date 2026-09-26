import { DESIGN_WIDTH, type Insets, type Rect } from '@/models/geometry'
import type { Project } from '@/models/project'
import { even } from '@/utils/math'

export interface Layout {
  /** Design px → output px. */
  scale: number
  width: number
  height: number
  video: Rect
  zones: { top: Rect; bottom: Rect }
  safe: Insets
}

/** Largest source-aspect rect that fits inside the box, centered. */
export function containRect(srcWidth: number, srcHeight: number, box: Rect): Rect {
  const scale = Math.min(box.width / srcWidth, box.height / srcHeight)
  const width = even(srcWidth * scale)
  const height = even(srcHeight * scale)
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
}

/**
 * The single layout function for preview (1080×1920) and every export size (PLAN §4, fix A4).
 * Returns null until a source video is loaded.
 */
export function computeLayout(project: Project, outWidth: number, outHeight: number): Layout | null {
  const { source, videoFrame: vf, canvas } = project
  if (!source) return null

  const scale = outWidth / DESIGN_WIDTH
  const base = containRect(source.width, source.height, { x: 0, y: 0, width: outWidth, height: outHeight })
  const width = even(base.width * vf.scale)
  const height = even(base.height * vf.scale)
  const x = even((outWidth - width) / 2 + vf.offsetX * scale)
  const y = even((outHeight - height) / 2 + vf.offsetY * scale)

  const s = canvas.safeArea
  return {
    scale,
    width: outWidth,
    height: outHeight,
    video: { x, y, width, height },
    zones: {
      top: { x: 0, y: 0, width: outWidth, height: Math.max(0, y) },
      bottom: { x: 0, y: y + height, width: outWidth, height: Math.max(0, outHeight - (y + height)) },
    },
    safe: {
      top: Math.round(s.top * scale),
      right: Math.round(s.right * scale),
      bottom: Math.round(s.bottom * scale),
      left: Math.round(s.left * scale),
    },
  }
}
