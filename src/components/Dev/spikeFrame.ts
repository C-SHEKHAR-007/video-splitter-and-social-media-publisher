import type { Rect } from '@/models/geometry'

/**
 * DEV STUB for the Phase 2 pipeline spike — not the real renderer (that is render/overlayRenderer, Phase 3).
 * Background + transparent video hole + a #FF0050 box + a white "logo" overlapping the video.
 */
export async function renderSpikeFrame(video: Rect): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(1080, 1920)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas unavailable')

  ctx.fillStyle = '#101010'
  ctx.fillRect(0, 0, 1080, 1920)
  ctx.clearRect(video.x, video.y, video.width, video.height)

  ctx.fillStyle = '#FF0050'
  ctx.fillRect(100, 100, 400, 200)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = 'bold 72px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.fillText('SPIKE', 150, 200)

  // Overlaps the bottom edge of the video to prove layers can sit on top of it.
  ctx.fillRect(800, video.y + video.height - 80, 160, 160)

  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}
