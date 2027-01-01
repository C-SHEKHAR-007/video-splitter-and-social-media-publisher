import { computeLayout } from '@/layout/computeLayout'
import type { Project } from '@/models/project'
import { ensureFonts } from './fonts'
import { loadAllAssets } from './images'
import { drawExportFrame } from './overlayRenderer'
import { resolveTokens, type TokenContext } from './tokens'

export interface RasterizedFrame {
  png: Uint8Array
  /** Text layers that overflow their box for this part. */
  overflow: string[]
}

/**
 * The export frame for one part at the output size: background, a transparent hole over the video,
 * then layers, all by the same renderer as the preview (PLAN §6). Runs on the main renderer thread so
 * OffscreenCanvas shares the document's fonts.
 */
export async function rasterizeFrame(
  project: Project,
  tokens: TokenContext,
  outWidth: number,
  outHeight: number,
): Promise<RasterizedFrame> {
  const designLayout = computeLayout(project, project.canvas.width, project.canvas.height)
  const outLayout = computeLayout(project, outWidth, outHeight)
  if (!designLayout || !outLayout) throw new Error('Import a video first')

  await ensureFonts(project, [tokens])
  const images = await loadAllAssets(project.assets)
  const canvas = new OffscreenCanvas(outWidth, outHeight)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas unavailable')

  const results = drawExportFrame(
    ctx,
    { project, designLayout, images, tokens, scale: outWidth / project.canvas.width },
    outLayout.video,
  )
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    overflow: [...results].filter(([, r]) => r.overflow).map(([id]) => id),
  }
}

/** Parts whose resolved text is identical share one PNG. */
export function frameKey(project: Project, tokens: TokenContext): string {
  return JSON.stringify(
    project.layers.map((l) => (l.type === 'text' && l.visible ? resolveTokens(l.text, tokens) : '')),
  )
}
