import { z } from 'zod'
import { AfterExportSchema } from '@shared/publishing'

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

export const thumbnailSchema = z.object({
  path: z.string().min(1).max(4096),
  timeSec: z.number().nonnegative().finite(),
  width: z.number().int().min(16).max(640),
})

const fps = z.object({ num: z.number().int().positive(), den: z.number().int().positive() })
const png = z.instanceof(Uint8Array).refine((b) => b.byteLength < 64 * 1024 * 1024, 'PNG too large')
// Any even size the canvas allows (yuv420p needs even dimensions).
const dimension = z
  .number()
  .int()
  .min(32)
  .max(4096)
  .refine((n) => n % 2 === 0, 'must be even')
const outputSize = z.object({ width: dimension, height: dimension })
// A bare file name: no directories, no traversal.
// Linux allows 255 bytes per name: the window keeps names to 230 + " (NN).mp4" (filename.ts).
const fileName = z
  .string()
  .min(5)
  .max(255)
  .refine((n) => Buffer.byteLength(n, 'utf8') <= 255, 'File name too long')
  .regex(/^[^/\\\0]+\.mp4$/, 'Invalid file name')
  .refine((n) => n !== '..' && !n.startsWith('.'), 'Invalid file name')

export const exportBatchSchema = z
  .object({
    sourcePath: z.string().min(1).max(4096),
    projectDir: z.string().min(1).max(4096),
    projectName: z.string().max(500),
    output: z.object({ width: z.number().int(), height: z.number().int(), fps: fps.nullable() }),
    videoRect: rect,
    quality: z.enum(['fast', 'balanced', 'high']),
    encoder: z.enum(['libx264', 'h264_vaapi', 'h264_nvenc']),
    mode: z.enum(['reencode', 'copy']),
    includeAudio: z.boolean(),
    audioFades: z.boolean(),
    jobs: z
      .array(
        z.object({
          id: z.string().min(1).max(100),
          partIndex: z.number().int().nonnegative(),
          label: z.string().max(200),
          startFrame: z.number().int().nonnegative(),
          endFrame: z.number().int().positive(),
          fileName,
          pngIndex: z.number().int().nonnegative(),
          partNumber: z.number().int().positive().max(100_000).optional(),
          partTotal: z.number().int().positive().max(100_000).optional(),
        }),
      )
      .min(1)
      .max(1000),
    pngs: z.array(png).max(1000),
    snapshot: z.unknown(),
    afterExport: AfterExportSchema.optional(),
  })
  .refine((b) => outputSize.safeParse(b.output).success, 'Unsupported output size')
  .refine(
    (b) =>
      b.jobs.every((j) => (b.mode === 'copy' || j.pngIndex < b.pngs.length) && j.endFrame > j.startFrame),
    'Invalid job',
  )
  .refine(
    (b) => new Set(b.jobs.map((j) => j.fileName)).size === b.jobs.length,
    'Two parts would get the same file name',
  )

export const cancelSchema = z.object({
  batchId: z.string().min(1).max(100),
  jobId: z.string().max(100).optional(),
})

export const testFrameSchema = z.object({
  sourcePath: z.string().min(1).max(4096),
  frame: z.number().int().nonnegative(),
  output: outputSize,
  videoRect: rect,
  png,
})

export const folderSchema = z.string().min(1).max(4096)

export const saveFileSchema = z.object({
  title: z.string().max(200),
  defaultName: z.string().max(200),
  filters: z
    .array(z.object({ name: z.string().max(100), extensions: z.array(z.string().max(20)).max(20) }))
    .max(10),
})

export const readTextSchema = z.string().min(1).max(4096)

/** Projects embed images, so allow up to 200 MB of JSON. */
export const writeTextSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(4096)
    .regex(/\.(json|reelproj)$/i, 'Only project and data files can be written'),
  data: z.string().max(200 * 1024 * 1024),
})

export const appDirKindSchema = z.enum(['templates', 'autosave'])

export const appFileSchema = z.object({
  kind: appDirKindSchema,
  name: z
    .string()
    .min(6)
    .max(200)
    .regex(/^[^/\\\0]+\.json$/, 'Invalid file name'),
})

export const createProjectSchema = z.object({
  name: z.string().max(500),
  importedFrom: z.string().max(4096).optional(),
})

export const copySourceSchema = z.object({
  projectDir: z.string().min(1).max(4096),
  path: z.string().min(1).max(4096),
})
