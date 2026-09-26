import type { MediaInfo } from '@shared/media'
import { createId } from '../utils/ids'
import { DEFAULT_EXPORT_SETTINGS, type ExportSettings } from './export'
import { DESIGN_HEIGHT, DESIGN_WIDTH, type Insets } from './geometry'
import type { ImageAsset, Layer } from './layer'
import type { PartMeta } from './timeline'

export const SCHEMA_VERSION = 1

export interface SourceVideo extends MediaInfo {
  path: string
}

export type Background =
  | { type: 'color'; color: string }
  | { type: 'gradient'; from: string; to: string; angle: number }
  | { type: 'image'; assetId: string; fit: 'cover' | 'contain' }

export interface VideoFrame {
  /** 1 = contain. */
  scale: number
  offsetX: number
  offsetY: number
}

export interface Project {
  schemaVersion: typeof SCHEMA_VERSION
  id: string
  name: string
  source: SourceVideo | null
  canvas: {
    width: typeof DESIGN_WIDTH
    height: typeof DESIGN_HEIGHT
    background: Background
    safeArea: Insets
  }
  videoFrame: VideoFrame
  /** Array order = z-order; all above the video. */
  layers: Layer[]
  assets: Record<string, ImageAsset>
  /** Integer frame numbers, sorted, unique, 0 < f < frameCount. */
  splits: number[]
  /** Keyed by the part's start frame. */
  partMeta: Record<string, PartMeta>
  export: ExportSettings
}

/** Approximate Reels UI overlap; editable per project (PLAN §4, fix P1). */
export const DEFAULT_SAFE_AREA: Insets = { top: 160, right: 160, bottom: 420, left: 40 }

export function createEmptyProject(name = 'Untitled'): Project {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: createId(),
    name,
    source: null,
    canvas: {
      width: DESIGN_WIDTH,
      height: DESIGN_HEIGHT,
      background: { type: 'color', color: '#101014' },
      safeArea: { ...DEFAULT_SAFE_AREA },
    },
    videoFrame: { scale: 1, offsetX: 0, offsetY: 0 },
    layers: [],
    assets: {},
    splits: [],
    partMeta: {},
    export: { ...DEFAULT_EXPORT_SETTINGS },
  }
}
