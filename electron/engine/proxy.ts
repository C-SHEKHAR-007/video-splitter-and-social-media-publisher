import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaInfo } from '@shared/media'
import { appDir } from './appDirs'
import { touch } from './cacheFiles'
import { ffmpegAtLeast } from './engineCheck'
import { toneMapFilter } from './ffmpegArgs'
import { runFfmpeg, type RunProgress } from './runner'

/** Codecs Chromium plays on Linux. Anything else (HEVC, ProRes, MPEG-2…) or HDR gets a preview copy. */
const PLAYABLE = new Set(['h264', 'vp8', 'vp9', 'av1'])

export function needsProxy(info: Pick<MediaInfo, 'videoCodec' | 'hdr'>): boolean {
  return !PLAYABLE.has(info.videoCodec) || info.hdr !== null
}

async function proxyPath(source: string): Promise<string> {
  const { mtimeMs, size } = await stat(source)
  const key = createHash('sha1').update(`${source}|${mtimeMs}|${size}|v1`).digest('hex')
  return join(await appDir('proxies'), `${key}.mp4`)
}

/** An existing, complete preview copy for this exact file, if one was made before. */
export async function findProxy(source: string): Promise<string | null> {
  const path = await proxyPath(source)
  if (!existsSync(path)) return null
  void touch(path) // used: keep it through cache eviction
  return path
}

/** Pure: ffmpeg args for a preview copy. Same frames and timestamps as the source, so frame numbers line up. */
export function proxyArgs(
  source: string,
  info: Pick<MediaInfo, 'hdr' | 'hasAudio'>,
  output: string,
  /** ffmpeg before 5.1 (Ubuntu 22.04 has 4.4) only knows the option's old name. */
  oldVsync = false,
): string[] {
  // Short side 540 px (portrait phone clips stay 540 wide).
  const scale = "scale=w='if(gt(iw,ih),-2,540)':h='if(gt(iw,ih),540,-2)':flags=bilinear"
  const vf = [...(info.hdr ? [toneMapFilter(info.hdr)] : []), scale, 'format=yuv420p']
  return [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-y',
    '-nostats',
    '-progress',
    'pipe:1',
    '-i',
    source,
    '-map',
    '0:v:0',
    ...(info.hasAudio ? ['-map', '0:a:0'] : []),
    '-vf',
    vf.join(','),
    // Keep every frame at its original timestamp (no duplication or dropping, even for VFR).
    oldVsync ? '-vsync' : '-fps_mode',
    'passthrough',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '26',
    '-g',
    '30',
    '-bf',
    '0',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '96k'] : []),
    '-movflags',
    '+faststart',
    output,
  ]
}

/** Makes (or reuses) the preview copy. The partial file is only renamed into place when complete. */
export async function createProxy(
  source: string,
  info: MediaInfo,
  opts: { signal?: AbortSignal; onProgress?: (p: RunProgress) => void },
): Promise<{ ok: boolean; path: string | null; error?: string; cancelled?: boolean }> {
  const final = await proxyPath(source)
  if (existsSync(final)) return { ok: true, path: final }
  // A partial name per run: an aborted run's cleanup must never delete a newer run's file.
  const partial = final.replace(/\.mp4$/, `.part-${process.pid}-${Date.now()}.mp4`)
  const result = await runFfmpeg(proxyArgs(source, info, partial, !(await ffmpegAtLeast(5, 1))), {
    durationSec: info.duration,
    outputPath: partial,
    ...opts,
  })
  if (!result.ok) return { ok: false, path: null, cancelled: result.cancelled, error: result.stderrTail }
  await rename(partial, final)
  return { ok: true, path: final }
}
