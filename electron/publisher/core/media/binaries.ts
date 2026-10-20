/** The ffmpeg and ffprobe the engine runs: Reel Studio's configured binaries (PATH by default). */
let binaries = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }

export function setMediaBinaries(next: { ffmpeg: string; ffprobe: string }): void {
  binaries = { ...next }
}

export function mediaBinaries(): { ffmpeg: string; ffprobe: string } {
  return binaries
}
