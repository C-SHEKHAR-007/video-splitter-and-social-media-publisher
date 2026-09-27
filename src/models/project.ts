import type { MediaInfo } from '@shared/media'
import { createId } from '../utils/ids'
import { DEFAULT_EXPORT_SETTINGS, type ExportSettings } from './export'
import type { CanvasPreset } from './canvasPresets'
import type { Insets, Rect } from './geometry'
import type { ImageAsset, Layer } from './layer'
import type { PartMeta } from './timeline'

export const SCHEMA_VERSION = 2

export interface SourceVideo extends MediaInfo {
  path: string
}

export type Background =
  | { type: 'color'; color: string }
  | { type: 'gradient'; from: string; to: string; angle: number }
  | { type: 'image'; assetId: string; fit: 'cover' | 'contain' }

/** Where the video sits on the canvas, in canvas px. Always the source's aspect ratio; may extend past the edges. */
export type VideoFrame = Rect

export interface Project {
  schemaVersion: typeof SCHEMA_VERSION
  id: string
  name: string
  source: SourceVideo | null
  /** The output frame. Any even size; the user chooses it (PLAN rev. 3). */
  canvas: {
    width: number
    height: number
    /** "original" follows the source video's size when a video is imported or replaced. */
    preset: CanvasPreset
    background: Background
    /** Optional Reels-UI guide; off unless the user turns it on. */
    safeAreaEnabled: boolean
    safeArea: Insets
  }
  videoFrame: VideoFrame
  /** Array order = z-order; all drawn above the video. */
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
    // Until a video is imported: a 16:9 canvas; "original" then adopts the video's size.
    canvas: {
      width: 1920,
      height: 1080,
      preset: 'original',
      background: { type: 'color', color: '#101014' },
      safeAreaEnabled: false,
      safeArea: { ...DEFAULT_SAFE_AREA },
    },
    videoFrame: { x: 0, y: 0, width: 1920, height: 1080 },
    layers: [],
    assets: {},
    splits: [],
    partMeta: {},
    export: { ...DEFAULT_EXPORT_SETTINGS },
  }
}
