import { z } from 'zod'

const rect = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})

export const openFileSchema = z.object({
  title: z.string().max(200),
  filters: z
    .array(z.object({ name: z.string().max(100), extensions: z.array(z.string().max(10)).max(20) }))
    .max(10),
})

export const probeSchema = z.string().min(1).max(4096)

export const spikeSchema = z
  .object({
    sourcePath: z.string().min(1).max(4096),
    startFrame: z.number().int().nonnegative(),
    endFrame: z.number().int().positive(),
    videoRect: rect,
    framePng: z.instanceof(Uint8Array).refine((b) => b.byteLength < 64 * 1024 * 1024, 'PNG too large'),
  })
  .refine((r) => r.endFrame > r.startFrame, 'endFrame must be after startFrame')

export const showInFolderSchema = z.string().min(1).max(4096)

export const thumbnailSchema = z.object({
  path: z.string().min(1).max(4096),
  timeSec: z.number().nonnegative().finite(),
  width: z.number().int().min(16).max(640),
})
