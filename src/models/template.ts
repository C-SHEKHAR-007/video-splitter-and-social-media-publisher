import { z } from 'zod'
import type { ImageAsset, Layer } from './layer'
import type { Project, VideoFrame } from './project'
import { assetSchema, canvasSchema, layerSchema, videoFrameSchema } from './projectSchema'

/** A reusable design: canvas (background + safe area) + video position + layers + assets. No video, no splits. */
export interface Template {
  format: 'reel-studio-template'
  schemaVersion: 1
  id: string
  name: string
  builtIn?: boolean
  canvas: Project['canvas']
  videoFrame: VideoFrame
  layers: Layer[]
  assets: Record<string, ImageAsset>
}

export const templateSchema = z.object({
  format: z.literal('reel-studio-template'),
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  builtIn: z.boolean().optional(),
  canvas: canvasSchema,
  videoFrame: videoFrameSchema,
  layers: z.array(layerSchema),
  assets: z.record(z.string(), assetSchema),
})
