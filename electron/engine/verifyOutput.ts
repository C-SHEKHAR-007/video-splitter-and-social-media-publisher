import { spawn } from 'node:child_process'
import { binaryPath } from './binaries'
import { startsWith } from './fastSplit'

export interface ExpectedOutput {
  frames: number
  /** How many may be missing at the end (rounding when the frame rate changes). */
  tolerance: number
  /** Fast split: the packet sizes the part must start with. */
  sizes?: number[] | null
}

/** Frames in an MP4, from its index (nothing is decoded); null when the file can't be read. */
function storedFrames(path: string): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(
      binaryPath('ffprobe'),
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', path],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    )
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', () => resolve(null))
    child.on('close', (code) => resolve(code === 0 ? parseInt(out, 10) || 0 : null))
  })
}

/**
 * ffmpeg can exit without an error and still have written an empty or short file (a part past the real end
 * of the video, damaged data). Returns what is wrong with a part, or null when it holds what was asked for.
 */
export async function checkOutput(path: string, want: ExpectedOutput): Promise<string | null> {
  const got = await storedFrames(path)
  if (got === null) return 'The exported file could not be read back.'
  if (got > want.frames) return `The part came out too long: ${got} frames instead of ${want.frames}.`
  if (got < Math.max(1, want.frames - want.tolerance))
    return `Only ${got} of ${want.frames} frames could be exported. The video may be damaged here, or end earlier than it says.`
  if (want.sizes && !(await startsWith(path, want.sizes)))
    return 'The copied part did not start at its cut. Use Re-encode for this video.'
  return null
}
