/** Frames 300–599 when the video is long enough, otherwise the middle third. */
export function spikeRange(frameCount: number): { start: number; end: number } {
  if (frameCount >= 600) return { start: 300, end: 600 }
  const start = Math.floor(frameCount / 3)
  return { start, end: Math.max(start + 1, Math.min(frameCount, start * 2)) }
}
