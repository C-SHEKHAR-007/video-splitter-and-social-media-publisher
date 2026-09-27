import { createEmptyProject, type Project, type SourceVideo } from '@/models/project'
import { fitVideo } from '@/layout/videoFit'

export function source(width: number, height: number, patch: Partial<SourceVideo> = {}): SourceVideo {
  return {
    path: '/v.mp4',
    width,
    height,
    duration: 60,
    fps: { num: 30, den: 1 },
    frameCount: 1800,
    isVfr: false,
    hasAudio: true,
    videoCodec: 'h264',
    colorSpace: 'bt709',
    colorRange: 'tv',
    hdr: null,
    sizeBytes: 1,
    ...patch,
  }
}

/** A project with a video fitted into a canvas of the given size. */
export function projectWith(
  src: SourceVideo,
  canvas: { width: number; height: number } = src,
  patch: Partial<Project> = {},
): Project {
  const p = createEmptyProject()
  p.source = src
  p.canvas = { ...p.canvas, ...canvas, preset: 'custom' }
  p.videoFrame = fitVideo(src, p.canvas, 'fit')
  return { ...p, ...patch }
}
