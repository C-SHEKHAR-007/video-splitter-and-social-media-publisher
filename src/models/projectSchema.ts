import { z } from 'zod'
import { DEFAULT_EXPORT_SETTINGS } from './export'

const color = z.string().regex(/^#([0-9a-f]{6}|[0-9a-f]{8})$/i)
const finite = z.number().finite()
const insets = z.object({ top: finite, right: finite, bottom: finite, left: finite })
const anchor = z.enum(['canvas', 'top-zone', 'bottom-zone', 'video'])

const layerBase = {
  id: z.string().min(1),
  name: z.string(),
  anchor,
  x: finite,
  y: finite,
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: finite,
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
}

const textLayer = z.object({
  ...layerBase,
  type: z.literal('text'),
  text: z.string(),
  fontFamily: z.string(),
  fontSize: z.number().positive(),
  fontWeight: z.union([
    z.literal(400),
    z.literal(500),
    z.literal(600),
    z.literal(700),
    z.literal(800),
    z.literal(900),
  ]),
  italic: z.boolean(),
  color,
  align: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']),
  lineHeight: z.number().positive(),
  letterSpacing: finite,
  autoFit: z.boolean(),
  stroke: z.object({ color, width: z.number().nonnegative() }).optional(),
  shadow: z.object({ color, blur: z.number().nonnegative(), offsetX: finite, offsetY: finite }).optional(),
  box: z.object({ color, padding: z.number().nonnegative(), radius: z.number().nonnegative() }).optional(),
})

const imageLayer = z.object({
  ...layerBase,
  type: z.literal('image'),
  assetId: z.string().min(1),
  fit: z.enum(['contain', 'cover', 'stretch']),
  radius: z.number().nonnegative(),
})

export const layerSchema = z.discriminatedUnion('type', [textLayer, imageLayer])

export const assetSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  mime: z.string(),
  dataUrl: z.string().startsWith('data:image/'),
  width: z.number().positive(),
  height: z.number().positive(),
})

export const backgroundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('color'), color }),
  z.object({ type: z.literal('gradient'), from: color, to: color, angle: finite }),
  z.object({ type: z.literal('image'), assetId: z.string().min(1), fit: z.enum(['cover', 'contain']) }),
])

const evenSize = z
  .number()
  .int()
  .min(64)
  .max(4096)
  .refine((n) => n % 2 === 0, 'must be even')

export const canvasSchema = z.object({
  width: evenSize,
  height: evenSize,
  preset: z.enum(['original', '9:16', '16:9', '1:1', '4:5', 'custom']),
  background: backgroundSchema,
  safeAreaEnabled: z.boolean(),
  safeArea: insets,
})

export const videoFrameSchema = z.object({
  x: finite,
  y: finite,
  width: z.number().positive(),
  height: z.number().positive(),
})

const sourceSchema = z.object({
  path: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  duration: z.number().positive(),
  fps: z.object({ num: z.number().int().positive(), den: z.number().int().positive() }),
  frameCount: z.number().int().positive(),
  isVfr: z.boolean(),
  hasAudio: z.boolean(),
  videoCodec: z.string(),
  colorSpace: z.enum(['bt709', 'bt601', 'bt2020', 'unknown']),
  colorRange: z.enum(['tv', 'pc', 'unknown']),
  hdr: z.enum(['hlg', 'pq']).nullable().default(null),
  sizeBytes: z.number().nonnegative(),
})

const exportSettingsSchema = z.object({
  mode: z.enum(['reencode', 'copy']).default('reencode'),
  outputScale: z.number().gt(0).max(1),
  fps: z.union([z.literal('source'), z.literal(30), z.literal(60)]),
  quality: z.enum(['fast', 'balanced', 'high']),
  encoder: z.enum(['libx264', 'h264_vaapi', 'h264_nvenc']),
  includeAudio: z.boolean(),
  audioFades: z.boolean(),
  // Left empty: the default (projects saved that way used to be refused as damaged).
  filenamePattern: z.string().transform((p) => (p.trim() ? p : DEFAULT_EXPORT_SETTINGS.filenamePattern)),
  outputDir: z.string().nullable(),
  maxPartSeconds: z.number().positive().nullable(),
})

export const projectSchema = z.object({
  schemaVersion: z.literal(2),
  id: z.string().min(1),
  name: z.string(),
  source: sourceSchema.nullable(),
  canvas: canvasSchema,
  videoFrame: videoFrameSchema,
  layers: z.array(layerSchema),
  assets: z.record(z.string(), assetSchema),
  splits: z.array(z.number().int().positive()),
  partMeta: z.record(z.string(), z.object({ name: z.string().optional(), excluded: z.boolean().optional() })),
  export: exportSettingsSchema,
})
