import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TestFrameRequest } from '@shared/export'
import { appDir } from './appDirs'
import { binaryPath } from './binaries'
import { buildFfmpegArgs } from './ffmpegArgs'
import { probe } from './probe'
import { runFfmpeg } from './runner'

/**
 * The WYSIWYG test frame (PLAN §7.5): encodes ONE frame through exactly the export pipeline
 * (same buildFfmpegArgs, H.264, BT.709), then decodes it to RGB PNG. Returns a data URL.
 */
export async function renderTestFrame(req: TestFrameRequest): Promise<string> {
  const info = await probe(req.sourcePath)
  const dir = join(await appDir('tmp'), `test-${randomUUID()}`)
  await mkdir(dir, { recursive: true })
  try {
    const framePng = join(dir, 'frame.png')
    const mp4 = join(dir, 'frame.mp4')
    const out = join(dir, 'out.png')
    await writeFile(framePng, req.png)
    const frame = Math.min(Math.max(0, req.frame), info.frameCount - 1)
    const result = await runFfmpeg(
      buildFfmpegArgs({
        source: {
          path: req.sourcePath,
          fps: info.fps,
          height: info.height,
          colorSpace: info.colorSpace,
          hasAudio: info.hasAudio,
          hdr: info.hdr,
          videoStart: info.videoStart,
        },
        startFrame: frame,
        endFrame: frame + 1,
        output: { ...req.output, fps: null },
        videoRect: req.videoRect,
        framePngPath: framePng,
        outputPath: mp4,
        quality: 'balanced',
        includeAudio: false,
        audioFades: false,
      }),
      { durationSec: 0.1, outputPath: mp4 },
    )
    if (!result.ok) throw new Error(result.stderrTail || 'Test frame failed')
    await decodeToPng(mp4, out)
    return `data:image/png;base64,${(await readFile(out)).toString('base64')}`
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function decodeToPng(input: string, output: string): Promise<void> {
  const args = [
    '-v',
    'error',
    '-y',
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    'scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
    output,
  ]
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath('ffmpeg'), args)
    let err = ''
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || 'Decode failed'))))
  })
}
