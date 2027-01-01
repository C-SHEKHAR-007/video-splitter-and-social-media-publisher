import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { appDir } from './appDirs'
import { touch, writeAtomic } from './cacheFiles'
import { binaryPath } from './binaries'
import { videoStartOf } from './probe'

/** A cached JPEG thumbnail at a time after the video's first frame, as a data URL (PLAN §8 part cards). */
export async function thumbnail(path: string, time: number, width: number): Promise<string> {
  const { mtimeMs, size } = await stat(path)
  const timeSec = time + (await videoStartOf(path, `${path}|${mtimeMs}|${size}`))
  const key = createHash('sha1')
    .update(`${path}|${mtimeMs}|${size}|${timeSec.toFixed(3)}|${width}`)
    .digest('hex')
  const file = join(await appDir('thumbs'), `${key}.jpg`)
  let jpeg: Buffer
  try {
    jpeg = await readFile(file)
    void touch(file)
  } catch {
    jpeg = await render(path, timeSec, width)
    await writeAtomic(file, jpeg)
  }
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`
}

function render(path: string, timeSec: number, width: number): Promise<Buffer> {
  const args = [
    '-v',
    'error',
    '-ss',
    timeSec.toFixed(3),
    '-i',
    path,
    '-frames:v',
    '1',
    '-vf',
    `scale=${width}:-2`,
    '-q:v',
    '4',
    '-f',
    'mjpeg',
    'pipe:1',
  ]
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath('ffmpeg'), args)
    const chunks: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => chunks.push(d))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 && chunks.length
        ? resolve(Buffer.concat(chunks))
        : reject(new Error(err.trim() || 'Thumbnail failed')),
    )
  })
}
