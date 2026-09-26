import type { Rect } from '@/models/geometry'

export interface CompareResult {
  /** Mean absolute difference per channel (0–255), outside the video (overlay/background). */
  overlayMeanDiff: number
  /** Share of overlay-area pixels whose largest channel difference is ≤ 24. */
  overlayMatch: number
  /** Same, inside the video (scaling + compression differ by design). */
  videoMeanDiff: number
  videoMatch: number
  diff: ImageData
}

/** Pixel comparison of preview vs exported frame, split into overlay area and video area. */
export function compareFrames(a: ImageData, b: ImageData, video: Rect, amplify = 4): CompareResult {
  const { width, height } = a
  const diff = new ImageData(width, height)
  const acc = { o: [0, 0, 0], v: [0, 0, 0] } as { o: number[]; v: number[] }
  for (let y = 0; y < height; y++) {
    const inY = y >= video.y && y < video.y + video.height
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const dr = Math.abs(a.data[i]! - b.data[i]!)
      const dg = Math.abs(a.data[i + 1]! - b.data[i + 1]!)
      const db = Math.abs(a.data[i + 2]! - b.data[i + 2]!)
      const bucket = inY && x >= video.x && x < video.x + video.width ? acc.v : acc.o
      bucket[0]! += dr + dg + db
      bucket[1]! += 1
      if (Math.max(dr, dg, db) <= 24) bucket[2]! += 1
      diff.data[i] = Math.min(255, dr * amplify)
      diff.data[i + 1] = Math.min(255, dg * amplify)
      diff.data[i + 2] = Math.min(255, db * amplify)
      diff.data[i + 3] = 255
    }
  }
  const stat = (b: number[]) => ({ mean: b[1] ? b[0]! / (b[1] * 3) : 0, match: b[1] ? b[2]! / b[1] : 1 })
  const o = stat(acc.o)
  const v = stat(acc.v)
  return { overlayMeanDiff: o.mean, overlayMatch: o.match, videoMeanDiff: v.mean, videoMatch: v.match, diff }
}
